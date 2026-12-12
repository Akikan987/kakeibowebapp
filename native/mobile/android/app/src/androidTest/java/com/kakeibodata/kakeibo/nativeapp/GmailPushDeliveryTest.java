package com.kakeibodata.kakeibo.nativeapp;

import android.Manifest;
import android.app.Activity;
import android.app.Instrumentation;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.UiAutomation;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.google.firebase.messaging.RemoteMessage;
import org.json.JSONObject;
import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;
import static org.junit.Assert.*;

/** An offline FCM fixture drives Android's notification and its tap action. */
@RunWith(AndroidJUnit4.class)
public class GmailPushDeliveryTest {
    private static final int NOTICE = 8311;
    private static final String DEVICE = "fixture-device-0123456789";
    private static final String REGISTRATION = "fixture-registration-0123456789";
    private static final String TEXT = "確認できるGmail候補があります";

    private static RemoteMessage candidate(String registration, String event) {
        return new RemoteMessage.Builder("offline-fixture").addData("event", "gmail-candidate")
            .addData("deviceId", DEVICE).addData("registrationId", registration).addData("eventId", event).build();
    }

    private static Notification posted(NotificationManager manager) {
        for (StatusBarNotification entry : manager.getActiveNotifications()) {
            if (entry.getId() == NOTICE) return entry.getNotification();
        }
        return null;
    }

    @Test public void onlyCurrentRegistrationPostsOnceAndTapsOpenTheCandidateRoute() throws Exception {
        Assume.assumeTrue("The debug build needs Firebase client configuration", BuildConfig.FCM_CONFIGURED);
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        UiAutomation automation = instrumentation.getUiAutomation();
        String owner = "fixture-gmail-owner";
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        boolean grantedByTest = Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED;
        if (grantedByTest) automation.grantRuntimePermission(context.getPackageName(), Manifest.permission.POST_NOTIFICATIONS);
        Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(MainActivity.class.getName(), null, false);
        Activity opened = null;
        try {
            DeviceState.setOwner(context, owner);
            new PrivateStore(context, "gmail_push").write("binding", new JSONObject().put("owner", DeviceState.owner(context))
                .put("deviceId", DEVICE).put("registrationId", REGISTRATION).toString());
            GmailPush.deliver(context, candidate("old-registration-012345", "first"));
            assertNull(posted(manager));

            GmailPush.deliver(context, candidate(REGISTRATION, "first"));
            Notification notice = posted(manager);
            assertNotNull("The current registration posts a real Android notification", notice);
            assertEquals(TEXT, notice.extras.getCharSequence(Notification.EXTRA_TEXT));
            assertEquals(Notification.VISIBILITY_PRIVATE, notice.visibility);
            manager.cancel(NOTICE);
            GmailPush.deliver(context, candidate(REGISTRATION, "first"));
            assertNull("A dismissed event is not reposted", posted(manager));

            GmailPush.deliver(context, candidate(REGISTRATION, "second"));
            Notification second = posted(manager);
            assertNotNull(second);
            assertNotNull(second.contentIntent);
            second.contentIntent.send();
            opened = monitor.waitForActivityWithTimeout(12000);
            assertNotNull("Notification opens the Capacitor activity", opened);
            assertEquals("kakeibo-native://gmail-candidates", opened.getIntent().getDataString());
        } finally {
            instrumentation.removeMonitor(monitor);
            if (opened != null) {
                Activity active = opened;
                instrumentation.runOnMainSync(active::finish);
            }
            DeviceState.setOwner(context, "");
            manager.cancel(NOTICE);
            // Revoking runtime permission kills the instrumentation process. The entire AVD is disposable.
        }
    }
}
