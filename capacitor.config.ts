import type { CapacitorConfig } from '@capacitor/cli'

// Native shell for the Android APK (built by .github/workflows/android.yml).
// The web build in dist/ is copied into the APK by `npx cap sync android`.
// Note: with TypeScript 7 the Capacitor CLI loads this file through Node's built-in type
// stripping, so keep it to erasable TypeScript (type-only imports, no enums/namespaces).

const BRAND_BG = '#0b0a12' // --bg (dark, the default theme) from src/styles/tokens.css

const config: CapacitorConfig = {
  appId: 'app.mise.recipes',
  appName: 'Igloo Eats',
  webDir: 'dist',
  // WebView background before the first paint (hidden behind the splash anyway).
  backgroundColor: BRAND_BG,
  server: {
    // Serve the app from https://localhost so it is a secure context (IndexedDB, clipboard, wake lock...).
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    // Remote debugging via chrome://inspect stays on for debug APKs only (Capacitor's default).
  },
  plugins: {
    SplashScreen: {
      // The app calls hideSplash() (src/lib/platform.ts) once the first screen has rendered,
      // so there is no flash of an empty WebView between the splash and the UI.
      launchAutoHide: false,
      launchFadeOutDuration: 200,
      backgroundColor: BRAND_BG,
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
      splashFullScreen: false,
      splashImmersive: false,
    },
    SystemBars: {
      // Edge-to-edge (enforced on Android 15+). 'css' passes the real insets through to
      // env(safe-area-inset-*) and also sets --safe-area-inset-* CSS variables on older WebViews.
      insetsHandling: 'css',
      // index.html uses viewport-fit=cover; telling Capacitor up front avoids a layout shift.
      initialViewportFitValueHint: 'cover',
    },
    CapacitorHttp: {
      // Do not patch window.fetch globally; platform.fetchText() calls CapacitorHttp explicitly.
      enabled: false,
    },
    FirebaseAuthentication: {
      // Google refuses OAuth inside WebViews: the plugin signs in natively and only hands back the Google ID token;
      // the Firebase JS SDK (src/lib/cloud/session.ts) signs in with it. Email + password never touch the plugin.
      skipNativeAuth: true,
      providers: ['google.com'],
    },
  },
}

export default config
