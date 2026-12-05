package app.mise.recipes;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.ViewPropertyAnimator;
import android.view.Window;
import android.view.WindowManager;
import android.view.animation.AccelerateInterpolator;
import android.view.animation.DecelerateInterpolator;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.ComponentDialog;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSObject;
import java.security.SecureRandom;
import org.json.JSONException;

/**
 * The recipe browser's window (opened by RecipeBrowserPlugin): a full-screen dialog over the app with a slim
 * dark-violet bar (close, back, the page's title and host), a thin load line, and a WebView.
 *
 * After every page load it runs the overlay script (src/lib/browserOverlay.js): the floating "Import recipe" button
 * and the scan. The overlay talks back through the "IglooBridge" JavascriptInterface. Every message must carry this
 * window's random token, which only the injected script knows (it is written into the script at injection time,
 * into the top frame only), so ads and other frames that also see the interface can't speak for the overlay.
 * Messages are checked and trimmed here before they reach the app; the page's HTML is the one large field.
 *
 * Back: stops a scan if one is running, else goes back a page, else closes. A crashed page renderer closes the
 * browser instead of taking the app with it.
 */
final class RecipeBrowserDialog extends ComponentDialog {

    interface Listener {
        void onBrowserMessage(JSObject message);

        void onBrowserClosed(RecipeBrowserDialog which, String reason);
    }

    // Colours from src/styles/tokens.css (the dark theme).
    private static final int BG = 0xFF0B0A12;
    private static final int BAR_TOP = 0xFF1B1733;
    private static final int BAR_BOTTOM = 0xFF120F21;
    private static final int INK = 0xFFECE8F6;
    private static final int INK_3 = 0xFF8A84A4;
    private static final int VIOLET = 0xFF9D7FFF;
    private static final int VIOLET_GLOW = 0xFFC4B2FF;
    private static final int CYAN = 0xFF7FD6FF;
    private static final int LINE = 0x24C8BAFF;
    private static final int RIPPLE = 0x33C4B2FF;

    private static final String TOKEN_MARK = "__IGLOO_TOKEN__";
    private static final String BRIDGE = "IglooBridge";
    private static final int MAX_MESSAGE = 6_500_000;
    private static final int MAX_HTML = 6_000_000;
    private static final int MAX_TEXT = 60_000;
    private static final int MAX_SHORT = 4_000;

    private final Activity activity;
    private final Listener listener;
    private final String token;
    private String script = "";

    private final LinearLayout root;
    private final LinearLayout bar;
    private final TextView titleView;
    private final TextView hostView;
    private final IconButton backButton;
    private final View loadLine;
    private WebView web;

    /** the https address last tried for a blocked http page (so it is tried once) */
    private String upgraded = null;
    private boolean scanning = false;
    private boolean closing = false;
    private boolean dismissed = false;
    private boolean shown = false;
    private String closeReason = "user";

    RecipeBrowserDialog(Activity activity, String script, Listener listener) {
        super(activity, android.R.style.Theme_DeviceDefault_NoActionBar);
        this.activity = activity;
        this.listener = listener;
        this.token = newToken();
        setScript(script);

        root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG);

        // Bar: close, back, title over host.
        bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { BAR_TOP, BAR_BOTTOM }));
        bar.setPadding(dp(6), dp(4), dp(14), dp(4));

        IconButton closeButton = new IconButton(activity, IconButton.CLOSE, density());
        closeButton.setOnClickListener(v -> close("user"));
        bar.addView(closeButton, new LinearLayout.LayoutParams(dp(44), dp(44)));

        backButton = new IconButton(activity, IconButton.BACK, density());
        backButton.setOnClickListener(v -> {
            if (web != null && web.canGoBack()) {
                web.goBack();
            }
        });
        backButton.setEnabled(false);
        backButton.setAlpha(0.32f);
        bar.addView(backButton, new LinearLayout.LayoutParams(dp(44), dp(44)));

        LinearLayout texts = new LinearLayout(activity);
        texts.setOrientation(LinearLayout.VERTICAL);
        texts.setPadding(dp(6), 0, 0, 0);
        titleView = new TextView(activity);
        titleView.setTextColor(INK);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f);
        titleView.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setIncludeFontPadding(false);
        hostView = new TextView(activity);
        hostView.setTextColor(INK_3);
        hostView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        hostView.setSingleLine(true);
        hostView.setEllipsize(TextUtils.TruncateAt.MIDDLE);
        hostView.setIncludeFontPadding(false);
        hostView.setPadding(0, dp(3), 0, 0);
        texts.addView(titleView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        texts.addView(hostView, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        bar.addView(texts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // A hairline under the bar, with the page's load progress drawn over it in violet.
        FrameLayout lineBox = new FrameLayout(activity);
        View hairline = new View(activity);
        hairline.setBackgroundColor(LINE);
        lineBox.addView(hairline, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(1) / 2), Gravity.BOTTOM));
        loadLine = new View(activity);
        loadLine.setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[] { VIOLET, VIOLET_GLOW, CYAN }));
        loadLine.setPivotX(0f);
        loadLine.setScaleX(0f);
        loadLine.setAlpha(0f);
        lineBox.addView(loadLine, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2), Gravity.BOTTOM));
        root.addView(lineBox, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(2)));

        web = makeWebView();
        root.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Edge to edge: the bar reaches under the status bar; the page stops above the navigation bar and keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets sys = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            bar.setPadding(dp(6), sys.top + dp(4), dp(14), dp(4));
            root.setPadding(sys.left, 0, sys.right, Math.max(sys.bottom, ime.bottom));
            return WindowInsetsCompat.CONSUMED;
        });

        setContentView(root);
        setCancelable(true);
        getOnBackPressedDispatcher().addCallback(new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                onBack();
            }
        });
        setOnDismissListener(d -> onDismissed());
    }

    @Override
    @SuppressWarnings("deprecation") // the bar colours only matter before Android 15, where they aren't deprecated
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        if (w == null) {
            return;
        }
        w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        w.setFormat(PixelFormat.TRANSLUCENT);
        w.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        w.setWindowAnimations(0);
        w.setDimAmount(0f);
        w.clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND
            | WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM);
        w.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
        w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = w.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            w.setAttributes(lp);
        }
        WindowCompat.setDecorFitsSystemWindows(w, false);
        if (Build.VERSION.SDK_INT < 35) {
            // From Android 15 on the bars are always transparent (edge to edge); before, colour them to match.
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(BG);
        }
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(w, w.getDecorView());
        bars.setAppearanceLightStatusBars(false);
        bars.setAppearanceLightNavigationBars(false);
    }

    @Override
    protected void onStart() {
        super.onStart();
        if (shown) {
            return;
        }
        shown = true;
        // Rise in: a short slide and fade, like the app's own screens.
        root.setAlpha(0f);
        root.setTranslationY(dp(36));
        root.animate().alpha(1f).translationY(0f).setDuration(300).setInterpolator(new DecelerateInterpolator(2.2f)).start();
        ViewCompat.requestApplyInsets(root);
    }

    // ------------------------------------------------------------------ API for the plugin (main thread)

    void setScript(String value) {
        script = value == null ? "" : value.replace(TOKEN_MARK, token);
    }

    void load(String url) {
        if (web == null || closing) {
            return;
        }
        showHost(url);
        titleView.setText(hostOf(url));
        web.loadUrl(url);
    }

    /** Hands a message (a JSON object) to the overlay. */
    void post(String json) {
        if (web == null || closing || json == null) {
            return;
        }
        web.evaluateJavascript("window.__iglooImport&&window.__iglooImport.receive(" + json + ")", null);
    }

    /** "imported" lifts the browser away in place (the review appears underneath); anything else slides it down. */
    void close(String reason) {
        if (closing) {
            return;
        }
        closing = true;
        closeReason = reason == null ? "user" : reason;
        boolean imported = "imported".equals(closeReason);
        root.animate().cancel();
        ViewPropertyAnimator out = root.animate().alpha(0f);
        if (imported) {
            out.scaleX(1.035f).scaleY(1.035f).setDuration(340).setInterpolator(new AccelerateInterpolator(1.3f));
        } else {
            out.translationY(dp(44)).setDuration(220).setInterpolator(new AccelerateInterpolator(1.6f));
        }
        out.withEndAction(this::dismissNow).start();
        // In case the animation never ends (animations off, window gone).
        root.postDelayed(this::dismissNow, 800);
    }

    void dismissNow() {
        if (dismissed) {
            return;
        }
        dismissed = true;
        try {
            dismiss();
        } catch (Exception e) {
            // The activity is already gone: still clean up and report.
            onDismissed();
        }
    }

    void pause() {
        if (web != null) {
            web.onPause();
        }
    }

    void resume() {
        if (web != null) {
            web.onResume();
        }
    }

    // ------------------------------------------------------------------------------------------ internals

    private boolean reported = false;

    private void onDismissed() {
        if (reported) {
            return;
        }
        reported = true;
        destroyWeb();
        listener.onBrowserClosed(this, closeReason);
    }

    private void onBack() {
        if (closing) {
            return;
        }
        if (scanning) {
            scanning = false;
            if (web != null) {
                web.evaluateJavascript("window.__iglooImport&&window.__iglooImport.cancel()", null);
            }
            JSObject m = new JSObject();
            m.put("type", "cancel");
            listener.onBrowserMessage(m);
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        close("user");
    }

    @SuppressLint({ "SetJavaScriptEnabled", "AddJavascriptInterface" })
    private WebView makeWebView() {
        WebView v = new WebView(activity);
        WebSettings s = v.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(true);
        s.setBuiltInZoomControls(true);
        s.setDisplayZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        // Sites serve WebViews a thinner page (or none); present as the phone's Chrome.
        String ua = s.getUserAgentString();
        if (ua != null) {
            s.setUserAgentString(ua.replace("; wv)", ")").replace(" Version/4.0", ""));
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(v, true);
        v.setBackgroundColor(BG);
        v.addJavascriptInterface(new Bridge(), BRIDGE);
        v.setWebViewClient(new Client());
        v.setWebChromeClient(new Chrome());
        return v;
    }

    private void destroyWeb() {
        WebView v = web;
        web = null;
        if (v == null) {
            return;
        }
        try {
            v.stopLoading();
            v.removeJavascriptInterface(BRIDGE);
            ViewParent parent = v.getParent();
            if (parent instanceof ViewGroup) {
                ((ViewGroup) parent).removeView(v);
            }
            v.destroy();
        } catch (Exception e) {
            // already torn down
        }
    }

    private void inject() {
        if (web != null && !closing && !script.isEmpty()) {
            web.evaluateJavascript(script, null);
        }
    }

    private void updateBack() {
        boolean can = web != null && web.canGoBack();
        backButton.setEnabled(can);
        backButton.animate().alpha(can ? 1f : 0.32f).setDuration(160).start();
    }

    private void showHost(String url) {
        String host = hostOf(url);
        if (!host.isEmpty()) {
            hostView.setText(url != null && url.startsWith("http://") ? "Not secure · " + host : host);
        }
    }

    private void showTitle(String title) {
        String t = title == null ? "" : title.trim();
        if (t.isEmpty() || t.startsWith("http://") || t.startsWith("https://") || t.equals("about:blank")) {
            return;
        }
        titleView.setText(t);
    }

    private void showLoad(int progress) {
        if (progress >= 100) {
            loadLine.animate().scaleX(1f).alpha(0f).setDuration(320).start();
            return;
        }
        if (loadLine.getAlpha() < 0.5f) {
            loadLine.animate().cancel();
            loadLine.setScaleX(0.04f);
            loadLine.setAlpha(1f);
        }
        loadLine.animate().scaleX(Math.max(0.06f, progress / 100f)).setDuration(220).start();
    }

    /** Opens what the browser can't (app links, mail, phone, intent: links) outside the app. */
    private void openOutside(String url) {
        try {
            Intent intent;
            if (url.startsWith("intent:")) {
                intent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                intent.setComponent(null);
                intent.setSelector(null);
            } else {
                intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            }
            activity.startActivity(intent);
        } catch (Exception e) {
            // No app for it: an intent: link may name a web page to show instead.
            try {
                if (url.startsWith("intent:") && web != null) {
                    String fallback = Intent.parseUri(url, Intent.URI_INTENT_SCHEME).getStringExtra("browser_fallback_url");
                    if (fallback != null && (fallback.startsWith("https://") || fallback.startsWith("http://"))) {
                        web.loadUrl(fallback);
                    }
                }
            } catch (Exception ignored) {
                // nothing to open
            }
        }
    }

    private void handle(String type, JSObject message) {
        if (closing) {
            return;
        }
        if ("scan".equals(type) || "ai".equals(type)) {
            scanning = true;
        } else if ("cancel".equals(type) || "dismiss".equals(type)) {
            scanning = false;
        }
        listener.onBrowserMessage(message);
        if ("finished".equals(type)) {
            scanning = false;
            close("imported");
        }
    }

    private final class Client extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri == null ? null : uri.getScheme();
            if (scheme == null || "http".equals(scheme) || "https".equals(scheme) || "about".equals(scheme)) {
                return false;
            }
            if ("data".equals(scheme) || "blob".equals(scheme) || "javascript".equals(scheme) || "file".equals(scheme)) {
                return true;
            }
            openOutside(uri.toString());
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            scanning = false;
            showHost(url);
            showLoad(5);
            JSObject m = new JSObject();
            m.put("type", "page");
            m.put("url", url == null ? "" : url);
            listener.onBrowserMessage(m);
        }

        @Override
        public void onPageCommitVisible(WebView view, String url) {
            inject();
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            inject();
            updateBack();
        }

        @Override
        public void doUpdateVisitedHistory(WebView view, String url, boolean isReload) {
            showHost(url);
            updateBack();
            // Pages that change their address without loading (single-page sites): look for a recipe again.
            view.evaluateJavascript("window.__iglooImport&&window.__iglooImport.check()", null);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            // Plain-http pages are blocked (no cleartext traffic): try the same page over https once.
            if (request == null || !request.isForMainFrame() || request.getUrl() == null) {
                return;
            }
            String url = request.getUrl().toString();
            if (url.startsWith("http://") && !url.equals(upgraded)) {
                upgraded = "https://" + url.substring("http://".length());
                view.loadUrl(upgraded);
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            // The page's renderer crashed or was killed: close the browser instead of taking the app down with it.
            if (view == web) {
                destroyWeb();
                close("crashed");
            }
            return true;
        }
    }

    private final class Chrome extends WebChromeClient {

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            showLoad(newProgress);
        }

        @Override
        public void onReceivedTitle(WebView view, String title) {
            showTitle(title);
        }
    }

    /** window.IglooBridge in the page. Called on a WebView thread: checked here, then handed to the main thread. */
    private final class Bridge {

        @JavascriptInterface
        public void postMessage(String json) {
            if (json == null || json.length() > MAX_MESSAGE) {
                return;
            }
            final JSObject in;
            try {
                in = new JSObject(json);
            } catch (JSONException e) {
                return;
            }
            if (!token.equals(in.optString("token", ""))) {
                return;
            }
            final String type = in.optString("type", "");
            final JSObject out = new JSObject();
            out.put("type", type);
            switch (type) {
                case "scan":
                    out.put("url", clip(webUrl(in.optString("url", "")), MAX_SHORT));
                    out.put("title", clip(in.optString("title", ""), MAX_SHORT));
                    out.put("html", clip(in.optString("html", ""), MAX_HTML));
                    out.put("text", clip(in.optString("text", ""), MAX_TEXT));
                    out.put("favicon", clip(webUrl(in.optString("favicon", "")), MAX_SHORT));
                    out.put("image", clip(webUrl(in.optString("image", "")), MAX_SHORT));
                    break;
                case "ai":
                case "cancel":
                case "dismiss":
                case "finished":
                    break;
                default:
                    return;
            }
            activity.runOnUiThread(() -> handle(type, out));
        }
    }

    /** A round, borderless icon button: lucide's X or arrow-left, drawn as strokes. */
    static final class IconButton extends View {
        static final int CLOSE = 0;
        static final int BACK = 1;

        private final int kind;
        private final float density;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();

        IconButton(Context context, int kind, float density) {
            super(context);
            this.kind = kind;
            this.density = density;
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            paint.setStrokeWidth(2.3f * density);
            paint.setColor(INK);
            RippleDrawable ripple = new RippleDrawable(ColorStateList.valueOf(RIPPLE), null, null);
            ripple.setRadius(Math.round(22 * density));
            setBackground(ripple);
            setClickable(true);
            setFocusable(true);
            setContentDescription(kind == CLOSE ? "Close" : "Back");
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float s = 22f * density / 24f; // 24-unit icon drawn at 22dp
            float ox = (getWidth() - 24f * s) / 2f;
            float oy = (getHeight() - 24f * s) / 2f;
            path.reset();
            if (kind == CLOSE) {
                path.moveTo(ox + 18 * s, oy + 6 * s);
                path.lineTo(ox + 6 * s, oy + 18 * s);
                path.moveTo(ox + 6 * s, oy + 6 * s);
                path.lineTo(ox + 18 * s, oy + 18 * s);
            } else {
                path.moveTo(ox + 12 * s, oy + 19 * s);
                path.lineTo(ox + 5 * s, oy + 12 * s);
                path.lineTo(ox + 12 * s, oy + 5 * s);
                path.moveTo(ox + 19 * s, oy + 12 * s);
                path.lineTo(ox + 5 * s, oy + 12 * s);
            }
            canvas.drawPath(path, paint);
        }
    }

    // ------------------------------------------------------------------------------------------ helpers

    private float density() {
        return activity.getResources().getDisplayMetrics().density;
    }

    private int dp(float v) {
        return Math.round(v * density());
    }

    private static String clip(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static String webUrl(String s) {
        return s.startsWith("https://") || s.startsWith("http://") ? s : "";
    }

    private static String hostOf(String url) {
        try {
            String host = Uri.parse(url).getHost();
            if (host == null) {
                return "";
            }
            return host.startsWith("www.") ? host.substring(4) : host;
        } catch (Exception e) {
            return "";
        }
    }

    private static String newToken() {
        byte[] bytes = new byte[16];
        new SecureRandom().nextBytes(bytes);
        StringBuilder sb = new StringBuilder();
        for (byte b : bytes) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }
}
