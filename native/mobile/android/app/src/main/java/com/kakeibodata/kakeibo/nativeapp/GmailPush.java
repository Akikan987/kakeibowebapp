package com.kakeibodata.kakeibo.nativeapp;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import com.google.android.gms.tasks.Task;
import com.google.firebase.messaging.FirebaseMessaging;
import com.google.firebase.messaging.RemoteMessage;
import java.lang.ref.WeakReference;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class GmailPush {
    private static final String CHANNEL = "gmail-candidates";
    private static final int NOTICE = 8311;
    private static final Uri OPEN = Uri.parse("kakeibo-native://gmail-candidates");
    private static volatile WeakReference<KakeiboDevicePlugin> listener = new WeakReference<>(null);
    private static Task<Void> resetTask;

    private GmailPush() {}

    static void attach(KakeiboDevicePlugin plugin) {
        listener = new WeakReference<>(plugin);
    }

    private static PrivateStore store(Context context) {
        return new PrivateStore(context, "gmail_push");
    }

    // All state reads and writes share the account-switch lock in DeviceState.
    private static JSONObject state(Context context) throws JSONException {
        String encoded = store(context).read("binding");
        return encoded == null ? new JSONObject() : new JSONObject(encoded);
    }

    private static void save(Context context, JSONObject state) throws Exception {
        store(context).write("binding", state.toString());
    }

    private static String owner(Context context, PluginCall call) {
        String uid = call.getString("owner", "");
        if (!uid.matches("[A-Za-z0-9_-]{1,128}")) throw new IllegalStateException();
        String hash = NotificationFilter.digest(uid);
        if (!hash.equals(DeviceState.owner(context))) throw new IllegalStateException();
        return hash;
    }

    static boolean permitted(Context context) {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return NotificationManagerCompat.from(context).areNotificationsEnabled()
            && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
    }

    static void status(Context context, PluginCall call) {
        synchronized (DeviceState.LOCK) {
            try {
                String owner = owner(context, call);
                JSONObject binding = state(context);
                boolean matches = owner.equals(binding.optString("owner"));
                String registration = matches ? binding.optString("registrationId") : "";
                boolean enabled = !registration.isEmpty();
                long age = System.currentTimeMillis() - binding.optLong("refreshedAt");
                boolean stale = age < 0 || age >= TimeUnit.DAYS.toMillis(1)
                    || !binding.optString("tokenHash").equals(binding.optString("latestHash"));
                call.resolve(new JSObject().put("configured", BuildConfig.FCM_CONFIGURED)
                    .put("permissionGranted", permitted(context)).put("enabled", enabled)
                    .put("deviceId", matches ? binding.optString("deviceId") : "")
                    .put("registrationId", registration).put("needsRefresh", enabled && stale));
            } catch (Exception error) { call.reject("現在の通知設定を確認できませんでした"); }
        }
    }

    static void prepare(Context context, PluginCall call) {
        synchronized (DeviceState.LOCK) {
            try {
                String owner = owner(context, call);
                if (!BuildConfig.FCM_CONFIGURED || !permitted(context)) {
                    call.reject("Firebaseの設定とAndroidの通知許可を確認してください");
                    return;
                }
                JSONObject binding = state(context);
                if (!owner.equals(binding.optString("owner"))) {
                    binding = new JSONObject().put("owner", owner).put("deviceId", UUID.randomUUID().toString());
                    save(context, binding);
                }
                String device = binding.getString("deviceId");
                String observedHash = binding.optString("latestHash");
                tokenForRegistration(context).addOnCompleteListener(result -> {
                    synchronized (DeviceState.LOCK) {
                        try {
                            JSONObject current = state(context);
                            if (!result.isSuccessful() || !matchesBinding(context, current, device)
                                    || !owner.equals(current.optString("owner")) || !permitted(context)) throw new IllegalStateException();
                            String token = result.getResult();
                            if (token == null || !token.matches("[A-Za-z0-9:_-]{32,4096}")) throw new IllegalStateException();
                            String digest = NotificationFilter.digest(token);
                            String latest = current.optString("latestHash");
                            if (!latest.equals(observedHash) && !latest.equals(digest)) throw new IllegalStateException();
                            current.put("preparedHash", digest).put("latestHash", digest);
                            save(context, current);
                            call.resolve(new JSObject().put("deviceId", device).put("token", token)
                                .put("registrationId", current.optString("registrationId")));
                        } catch (Exception ignored) { call.reject("Firebaseへの端末登録を確認できませんでした"); }
                    }
                });
            } catch (Exception error) { call.reject("このアカウントで通知登録を開始できませんでした"); }
        }
    }

    // If another account previously used this installation, avoid reusing its server-bound token.
    private static Task<String> tokenForRegistration(Context context) {
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        if (!DeviceState.preferences(context).getBoolean("gmail_reset_token", false)) return messaging.getToken();
        if (resetTask == null || resetTask.isComplete()) resetTask = messaging.deleteToken();
        return resetTask.onSuccessTask(ignored -> {
            synchronized (DeviceState.LOCK) {
                DeviceState.preferences(context).edit().remove("gmail_reset_token").commit();
                return messaging.getToken();
            }
        });
    }

    static void confirm(Context context, PluginCall call) {
        synchronized (DeviceState.LOCK) {
            try {
                JSONObject binding = state(context);
                String device = call.getString("deviceId", "");
                String token = call.getString("token", "");
                String registration = call.getString("registrationId", "");
                if (!owner(context, call).equals(binding.optString("owner")) || !matchesBinding(context, binding, device)
                        || !permitted(context) || !token.matches("[A-Za-z0-9:_-]{32,4096}")
                        || !registration.matches("[A-Za-z0-9_-]{16,128}")) throw new IllegalStateException();
                String digest = NotificationFilter.digest(token);
                if (!digest.equals(binding.optString("preparedHash"))) throw new IllegalStateException();
                binding.put("registrationId", registration).put("tokenHash", digest).put("refreshedAt", System.currentTimeMillis());
                binding.remove("preparedHash");
                save(context, binding);
                call.resolve();
            } catch (Exception error) { call.reject("アカウントまたは通知登録が変わりました"); }
        }
    }

    static void disable(Context context, PluginCall call) {
        synchronized (DeviceState.LOCK) {
            try {
                String owner = owner(context, call);
                JSONObject binding = state(context);
                if (binding.length() != 0 && (!owner.equals(binding.optString("owner"))
                        || !binding.optString("deviceId").equals(call.getString("deviceId", "")))) throw new IllegalStateException();
                clear(context);
                call.resolve();
            } catch (Exception error) { call.reject("現在の通知登録を確認できませんでした"); }
        }
    }

    static void clear(Context context) {
        synchronized (DeviceState.LOCK) {
            PrivateStore vault = store(context);
            if (vault.preferences.contains("binding")) {
                DeviceState.preferences(context).edit().putBoolean("gmail_reset_token", true).commit();
                vault.clear();
            }
            context.getSystemService(NotificationManager.class).cancel(NOTICE);
        }
    }

    private static boolean matchesBinding(Context context, JSONObject binding, String device) {
        String currentOwner = DeviceState.owner(context);
        return !currentOwner.isEmpty() && currentOwner.equals(binding.optString("owner"))
            && !device.isEmpty() && device.equals(binding.optString("deviceId"));
    }

    static void rotated(Context context, String token) throws Exception {
        synchronized (DeviceState.LOCK) {
            JSONObject binding = state(context);
            if (!matchesBinding(context, binding, binding.optString("deviceId"))) return;
            String digest = NotificationFilter.digest(token);
            binding.put("latestHash", digest);
            save(context, binding);
            if (!binding.optString("registrationId").isEmpty() && !digest.equals(binding.optString("tokenHash"))) {
                KakeiboDevicePlugin plugin = listener.get();
                if (plugin != null) plugin.notifyGmailTokenChanged();
            }
        }
    }

    private static boolean accepts(Context context, JSONObject binding, String device, String registration) {
        return BuildConfig.FCM_CONFIGURED && permitted(context) && matchesBinding(context, binding, device)
            && !registration.isEmpty() && registration.equals(binding.optString("registrationId"));
    }

    static void deliver(Context context, RemoteMessage message) throws Exception {
        Map<String, String> data = message.getData();
        String event = data.get("eventId"), device = data.get("deviceId"), registration = data.get("registrationId");
        if (!"gmail-candidate".equals(data.get("event")) || event == null || !event.matches("[A-Za-z0-9_-]{1,128}")
                || device == null || registration == null) return;
        synchronized (DeviceState.LOCK) {
            JSONObject binding = state(context);
            if (!accepts(context, binding, device, registration)) return;
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) return;
            JSONArray seen = binding.optJSONArray("seen");
            if (seen == null) seen = new JSONArray();
            String key = registration + ":" + event;
            for (int i = 0; i < seen.length(); i++) if (key.equals(seen.optString(i))) return;
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL, "Gmailの確認候補", NotificationManager.IMPORTANCE_DEFAULT));
            Intent intent = new Intent(Intent.ACTION_VIEW, OPEN, context, MainActivity.class)
                .putExtra("deviceId", device).putExtra("registrationId", registration)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            PendingIntent tap = PendingIntent.getActivity(context, NOTICE, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            manager.notify(NOTICE, new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_kakeibo).setContentTitle("家計簿")
                .setContentText("確認できるGmail候補があります").setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true).build());
            if (seen.length() >= 32) seen.remove(0);
            binding.put("seen", seen.put(key));
            save(context, binding);
        }
    }

    static void handleNotificationTap(Context context, Intent intent) {
        if (intent == null || !OPEN.equals(intent.getData())) return;
        synchronized (DeviceState.LOCK) {
            try {
                String device = intent.getStringExtra("deviceId"), registration = intent.getStringExtra("registrationId");
                if (device != null && registration != null && accepts(context, state(context), device, registration)) return;
            } catch (Exception ignored) { /* A stale or malformed tap opens only the normal start screen. */ }
            intent.setData(null);
        }
    }
}
