package com.husenonlinemarketing.app;

import android.net.Uri;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/** Helpers that decide which URLs belong to the storefront the app wraps. */
final class StoreUrls {

    private static final String APEX = "husenonlinemarketing.com";

    private StoreUrls() {}

    /** Origins (scheme://host[:port]) the native shell script may run on. */
    static Set<String> origins(String serverUrl) {
        Set<String> rules = new LinkedHashSet<>();
        Uri server = parse(serverUrl);
        if (server != null && server.getScheme() != null && server.getHost() != null) {
            String port = server.getPort() > 0 ? ":" + server.getPort() : "";
            rules.add(server.getScheme() + "://" + server.getHost() + port);
        }
        // The store is reachable on both the apex and www hosts.
        rules.add("https://" + APEX);
        rules.add("https://www." + APEX);
        return rules;
    }

    /** True when the URL is a page of the wrapped storefront. */
    static boolean isStore(String serverUrl, Uri url) {
        if (url == null || url.getHost() == null) return false;
        String host = url.getHost().toLowerCase(Locale.ROOT);
        if (host.equals(APEX) || host.equals("www." + APEX)) return true;
        Uri server = parse(serverUrl);
        return server != null && server.getHost() != null && host.equalsIgnoreCase(server.getHost());
    }

    static boolean isStore(String serverUrl, String url) {
        return url != null && isStore(serverUrl, Uri.parse(url));
    }

    /** /admin, /admin/..., /admin.html — the owner portal, never shown in the customer app. */
    static boolean isAdminPath(Uri url) {
        if (url == null || url.getPath() == null) return false;
        String p = url.getPath().toLowerCase(Locale.ROOT);
        while (p.length() > 1 && p.endsWith("/")) p = p.substring(0, p.length() - 1);
        return p.equals("/admin") || p.equals("/admin.html") || p.startsWith("/admin/");
    }

    /** The bundled offline page (served by Capacitor from assets/public). */
    static boolean isOfflinePage(String url) {
        if (url == null) return false;
        Uri u = Uri.parse(url);
        return "localhost".equalsIgnoreCase(u.getHost()) && u.getPath() != null && u.getPath().endsWith("/offline.html");
    }

    private static Uri parse(String url) {
        if (url == null || url.trim().isEmpty()) return null;
        try {
            return Uri.parse(url.trim());
        } catch (Exception e) {
            return null;
        }
    }
}
