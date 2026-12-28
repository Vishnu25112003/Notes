package com.notespace.app;

import android.graphics.Color;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {

    private boolean pageVisible = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        AppTheme.restore(this);
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        registerPlugin(AppTheme.class);
        registerPlugin(AppLock.class);
        registerPlugin(AppFiles.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Keep the splash screen until the page has drawn, so there is no blank screen in between
        splash.setKeepOnScreenCondition(() -> !pageVisible);
        bridge.addWebViewListener(
            new WebViewListener() {
                @Override
                public void onPageCommitVisible(WebView view, String url) {
                    pageVisible = true;
                }

                @Override
                public void onReceivedError(WebView view) {
                    pageVisible = true;
                }
            }
        );
        bridge.getWebView().setBackgroundColor(Color.TRANSPARENT);
    }
}
