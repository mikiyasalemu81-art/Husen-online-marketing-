package com.husenonlinemarketing.app;

import android.os.Bundle;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import com.getcapacitor.Logger;
import com.getcapacitor.WebViewListener;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * Husen Online Marketing — customer app.
 *
 * Wraps the live storefront (capacitor.config.ts → server.url) and adds native-only behaviour
 * without changing the website:
 *  - assets/husen-native-shell.js is injected at document start on store pages only
 *    (hides the admin trigger + PWA install prompts, blocks /admin, adds back-button support);
 *  - hardware back closes an open sheet, then goes back in history, then backgrounds the app;
 *  - the splash screen stays up until the first store page is visible (max 5 s).
 */
public class MainActivity extends BridgeActivity {

    private static final String TAG = "HusenApp";
    private static final String SHELL_ASSET = "husen-native-shell.js";
    private static final long MAX_SPLASH_MS = 5000;
    private static final String BACK_JS =
        "(function(){try{return !!(window.__husenNativeBack && window.__husenNativeBack());}catch(e){return false;}})()";

    private volatile boolean firstPageVisible = false;
    private long createdAt;
    private String shellScript;
    private boolean shellInjectedAtDocumentStart = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        createdAt = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> !firstPageVisible && SystemClock.uptimeMillis() - createdAt < MAX_SPLASH_MS);

        registerPlugin(AdminGuardPlugin.class);
        super.onCreate(savedInstanceState);

        if (getBridge() == null) {
            firstPageVisible = true;
            return;
        }

        getBridge().addWebViewListener(new WebViewListener() {
            @Override
            public void onPageCommitVisible(WebView view, String url) {
                firstPageVisible = true;
                injectShellFallback(view, url);
            }

            @Override
            public void onPageLoaded(WebView view) {
                firstPageVisible = true;
                injectShellFallback(view, view.getUrl());
            }

            @Override
            public void onReceivedError(WebView view) {
                firstPageVisible = true;
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onHardwareBack();
            }
        });
    }

    /**
     * Called by BridgeActivity after the WebView exists but before the Bridge loads the first
     * page — the right moment to register the document-start script so it runs before the
     * storefront's own scripts and the admin button is never painted.
     */
    @Override
    protected void load() {
        shellScript = readAsset(SHELL_ASSET);
        WebView webView = findViewById(com.getcapacitor.android.R.id.webview);
        String serverUrl = CapConfig.loadDefault(this).getServerUrl();

        if (webView != null && shellScript != null && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                WebViewCompat.addDocumentStartJavaScript(webView, shellScript, StoreUrls.origins(serverUrl));
                shellInjectedAtDocumentStart = true;
            } catch (IllegalArgumentException e) {
                Logger.warn(TAG, "Document-start injection unavailable, using page-load fallback: " + e.getMessage());
            }
        }
        super.load();
    }

    /** Older Android System WebView without DOCUMENT_START_SCRIPT: inject once the page is visible. */
    private void injectShellFallback(WebView view, String url) {
        if (shellInjectedAtDocumentStart || shellScript == null || view == null) return;
        if (StoreUrls.isStore(getBridge().getServerUrl(), url)) {
            view.evaluateJavascript(shellScript, null);
        }
    }

    private void onHardwareBack() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            moveTaskToBack(true);
            return;
        }
        // Offline page: going "back" would just retry the failed load — leave the app instead.
        if (StoreUrls.isOfflinePage(webView.getUrl())) {
            moveTaskToBack(true);
            return;
        }
        webView.evaluateJavascript(BACK_JS, (closedOverlay) -> {
            if ("true".equals(closedOverlay)) return; // closed cart / checkout / product sheet
            if (webView.canGoBack()) {
                webView.goBack();
            } else {
                moveTaskToBack(true); // root page: behave like a native app (keep state, go home)
            }
        });
    }

    private String readAsset(String name) {
        try (InputStream in = getAssets().open(name); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) != -1) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            Logger.error(TAG, "Could not read " + name, e);
            return null;
        }
    }
}
