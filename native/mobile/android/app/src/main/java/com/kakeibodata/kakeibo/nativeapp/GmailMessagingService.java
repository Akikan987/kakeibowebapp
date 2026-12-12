package com.kakeibodata.kakeibo.nativeapp;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

public final class GmailMessagingService extends FirebaseMessagingService {
    @Override public void onNewToken(String token) {
        try { GmailPush.rotated(this, token); } catch (Exception ignored) { /* Retry from the app on resume. */ }
    }

    @Override public void onMessageReceived(RemoteMessage message) {
        try { GmailPush.deliver(this, message); } catch (Exception ignored) { /* Never log notification data. */ }
    }
}
