# Husen Online Marketing — Android app

Native Android (Capacitor 8) container for the **live** storefront
`https://www.husenonlinemarketing.com`. The website's source, design and routing are not copied
or modified; every website deploy and every catalog edit shows up in the app immediately.

| | |
|---|---|
| App ID | `com.husenonlinemarketing.app` (debug builds: `…app.debug`) |
| Name | Husen Online Marketing |
| SDK | minSdk 24 (Android 7) · target/compile SDK 36 (Android 16) |
| Toolchain | Node 22+, **JDK 21**, Android SDK 36, Gradle 8.14 (wrapper) |

## What is native-only (website untouched)

| Behaviour | Where |
|---|---|
| Admin trigger (`#openAdminBtn`), admin modal and editor hidden before first paint | `android/app/src/main/assets/husen-native-shell.js`, injected by `MainActivity` with `WebViewCompat.addDocumentStartJavaScript` on store origins only |
| `/admin`, `/admin.html`, `/admin/*` blocked | `AdminGuardPlugin.java` (native navigation guard) + shell script redirect |
| Website "Install app" prompts hidden (sets the site's own `hom_app_installed` flag) | shell script |
| Hardware back: closes open cart / checkout / Chapa / product sheet → history back → background app | `MainActivity.onHardwareBack()` + `window.__husenNativeBack()` |
| Splash (store logo on `#faf7f5`) until the first page is visible (max 5 s) | `MainActivity`, `res/values/styles.xml`, `res/drawable/splash_icon.xml` |
| Edge-to-edge safe areas (status bar / gesture bar / keyboard) | Capacitor 8 core `SystemBars` plugin (`capacitor.config.ts`) |
| Store + Chapa checkout stay in-app; Telegram, TikTok, `tel:` open their own apps | `server.allowNavigation` |
| HTTPS only in release; cleartext only for the emulator dev host in debug | `res/xml/network_security_config.xml` (+ `src/debug/…`) |
| Offline page with retry / call / Telegram | `www-src/offline.html` → generated into `www/` (`server.errorPath`) |
| Cookies, `localStorage`, service worker | standard Android WebView storage, persisted per app |

## Build

```powershell
cd android-app
npm install
npm run apk:debug        # → android/app/build/outputs/apk/debug/app-debug.apk
```

If `JAVA_HOME` is not JDK 21, set it for the session first:

```powershell
$env:JAVA_HOME = "$env:LOCALAPPDATA\Android\Sdk\jdk-21"
```

Install on a phone/emulator: `adb install -r android/app/build/outputs/apk/debug/app-debug.apk`
or `npm run run:device`.

### Release (Play Store)

**Already done for v1.0:** the upload key `android/husen-release.jks` and its password file
`android/keystore.properties` exist (both git-ignored). **Back up both files somewhere safe**
(e.g. an encrypted USB drive or password manager). The signed bundle and APK are copied to
`release/`. The Play listing text, graphics, questionnaire answers and privacy policy are in
`play-store/`. For later updates, only step 3 below is needed.

1. Create a signing key once (only if starting over — keep it safe; you need it for every update):

   ```powershell
   & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -keystore android\husen-release.jks -alias husen -keyalg RSA -keysize 4096 -validity 10000
   ```

2. Create `android/keystore.properties` (git-ignored):

   ```properties
   storeFile=husen-release.jks
   storePassword=…
   keyAlias=husen
   keyPassword=…
   ```

3. Bump `versionCode` / `versionName` in `android/app/build.gradle`, then:

   ```powershell
   npm run aab:release   # → android/app/build/outputs/bundle/release/app-release.aab (upload to Play)
   npm run apk:release   # → android/app/build/outputs/apk/release/app-release.apk (side-load)
   ```

### Other scripts

| Script | Does |
|---|---|
| `npm run sync` | generates `www/` from `www-src/` (store URL + inline logo), copies it + config into the Android project |
| `npm run icons` | regenerates adaptive launcher icons from the repo's `icon-512.png` |
| `npm run open` | opens the project in Android Studio |
| `npm run screenshots` | re-creates the three 1080×1920 Play screenshots in `play-store/screenshots/` from the live store, using installed Chrome/Edge (or Playwright's Chromium) in headless mode with the app's own shell script. It only reads the store and never opens checkout. |

Point a debug build at the local dev server (emulator → host machine):

```powershell
$env:HUSEN_APP_URL = "http://10.0.2.2:3000"; npm run apk:debug
Remove-Item Env:HUSEN_APP_URL   # before building a release
```
