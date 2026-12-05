package com.husenonlinemarketing.app;

import android.net.Uri;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native navigation guard for the customer app: any attempt to navigate the WebView to the
 * store's admin pages (/admin, /admin.html, /admin/...) is cancelled. The admin portal is a
 * separate web app for the owner; the public website itself is not changed.
 */
@CapacitorPlugin(name = "HusenAdminGuard")
public class AdminGuardPlugin extends Plugin {

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (StoreUrls.isAdminPath(url) && StoreUrls.isStore(getBridge().getServerUrl(), url)) {
            Logger.debug("HusenAdminGuard", "Blocked admin navigation in customer app: " + url);
            return true; // handled: stay on the current page
        }
        return null; // let Capacitor decide (in-app for store/Chapa, external app otherwise)
    }
}
