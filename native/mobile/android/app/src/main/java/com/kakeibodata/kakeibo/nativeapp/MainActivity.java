package com.kakeibodata.kakeibo.nativeapp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private final SystemBarBackground systemBarBackground = new SystemBarBackground();
    private final BroadcastReceiver screenReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            PaymentWidget.updateAll(context);
        }
    };

    @Override public void onCreate(Bundle state) {
        GmailPush.handleNotificationTap(this, getIntent());
        registerPlugin(KakeiboDevicePlugin.class);
        super.onCreate(state);
        // Prevent account/notification details appearing in the recent-apps preview.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        adjustWebViewInsets();
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        updateSystemBarAppearance(dark, false);
        IntentFilter screen = new IntentFilter(Intent.ACTION_SCREEN_OFF);
        screen.addAction(Intent.ACTION_USER_PRESENT);
        ContextCompat.registerReceiver(this, screenReceiver, screen, ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    private void adjustWebViewInsets() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) return;
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        setTransparentSystemBars();
        WebView webView = getBridge().getWebView();
        ((View) webView.getParent()).setBackground(systemBarBackground);
        getWindow().setNavigationBarContrastEnforced(false);
        ViewCompat.setOnApplyWindowInsetsListener(webView, (view, windowInsets) -> {
            // Android enforces edge-to-edge. Keep fixed controls above both system bars and the keyboard.
            int systemArea = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets systemInsets = windowInsets.getInsets(systemArea);
            Insets insets = windowInsets.getInsets(systemArea | WindowInsetsCompat.Type.ime());
            systemBarBackground.setInsets(systemInsets);
            ViewGroup.MarginLayoutParams margins = (ViewGroup.MarginLayoutParams) view.getLayoutParams();
            if (margins.leftMargin != insets.left || margins.topMargin != insets.top
                || margins.rightMargin != insets.right || margins.bottomMargin != insets.bottom) {
                margins.setMargins(insets.left, insets.top, insets.right, insets.bottom);
                view.setLayoutParams(margins);
            }
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(webView);
    }

    void updateSystemBarAppearance(boolean dark, boolean navigationSurface) {
        int pageColor = dark ? 0xff091324 : 0xffedf1f7;
        int bottomColor = navigationSurface ? (dark ? 0xff101e33 : 0xffffffff) : pageColor;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            // The window also covers the area outside the WebView parent's bounds.
            // Its lower edge must use the same color as the visible navigation surface.
            getWindow().setBackgroundDrawable(new ColorDrawable(bottomColor));
            systemBarBackground.setColors(pageColor, bottomColor);
        } else {
            updateLegacySystemBarColors(pageColor, bottomColor);
        }
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setAppearanceLightStatusBars(!dark);
        bars.setAppearanceLightNavigationBars(!dark);
    }

    @SuppressWarnings("deprecation")
    private void setTransparentSystemBars() {
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
    }

    @SuppressWarnings("deprecation")
    private void updateLegacySystemBarColors(int pageColor, int bottomColor) {
        getWindow().setStatusBarColor(pageColor);
        getWindow().setNavigationBarColor(bottomColor);
    }

    private static final class SystemBarBackground extends Drawable {
        private final Paint paint = new Paint();
        private Insets insets = Insets.NONE;
        private int pageColor;
        private int bottomColor;

        void setInsets(Insets insets) {
            if (this.insets.equals(insets)) return;
            this.insets = insets;
            invalidateSelf();
        }

        void setColors(int pageColor, int bottomColor) {
            this.pageColor = pageColor;
            this.bottomColor = bottomColor;
            invalidateSelf();
        }

        @Override public void draw(Canvas canvas) {
            Rect bounds = getBounds();
            paint.setColor(pageColor);
            canvas.drawRect(bounds, paint);
            if (insets.bottom > 0 && bottomColor != pageColor) {
                // Leave side navigation bars and cutouts on the page surface in landscape.
                paint.setColor(bottomColor);
                canvas.drawRect(bounds.left + insets.left, bounds.bottom - insets.bottom,
                    bounds.right - insets.right, bounds.bottom, paint);
            }
        }

        @Override public void setAlpha(int alpha) {}
        @Override public void setColorFilter(ColorFilter colorFilter) {}
        @SuppressWarnings("deprecation")
        @Override public int getOpacity() { return PixelFormat.OPAQUE; }
    }

    @Override protected void onNewIntent(Intent intent) {
        GmailPush.handleNotificationTap(this, intent);
        super.onNewIntent(intent);
    }

    @Override public void onResume() {
        super.onResume();
        DeviceState.resume(this);
        PaymentWidget.updateAll(this);
    }

    @Override public void onDestroy() {
        unregisterReceiver(screenReceiver);
        super.onDestroy();
    }
}
