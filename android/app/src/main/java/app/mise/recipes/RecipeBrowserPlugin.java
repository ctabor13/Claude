package app.mise.recipes;

import android.app.Activity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * The recipe browser: a full-screen web browser inside Igloo Eats with a floating "Import recipe" button on every
 * page (RecipeBrowserDialog). JavaScript side: src/lib/browser.ts (openRecipeBrowser) and src/lib/browserImport.ts.
 *
 *   open({ url, script })   shows the browser (or navigates it, if open) and loads url; script is the page overlay
 *                           (src/lib/browserOverlay.js), run after every page load
 *   post({ message })       hands a message to the overlay: window.__iglooImport.receive(message)
 *   close({ reason })       closes it ("imported" fades it out in place; anything else slides it away)
 *
 * Events: "message" (from the overlay: scan / ai / cancel / dismiss / finished, and "page" when a new page starts
 * loading) and "closed" { reason } once it is gone (back, the close button, or close()).
 *
 * A dialog, not an Activity: it sits over the app's own activity, which stays resumed underneath, so the app keeps
 * running (parsing the page, pushing progress into the overlay, laying out the review screen) while the browser is
 * up, and nothing has to cross between activities. Registered in MainActivity.onCreate().
 */
@CapacitorPlugin(name = "RecipeBrowser")
public class RecipeBrowserPlugin extends Plugin implements RecipeBrowserDialog.Listener {

    private RecipeBrowserDialog dialog = null;

    @PluginMethod
    public void open(PluginCall call) {
        final String url = call.getString("url");
        final String script = call.getString("script", "");
        if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) {
            call.reject("Only web links can be opened.");
            return;
        }
        final Activity activity = getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("The app isn't ready.");
            return;
        }
        activity.runOnUiThread(() -> {
            try {
                if (dialog == null || !dialog.isShowing()) {
                    dialog = new RecipeBrowserDialog(activity, script, this);
                    dialog.show();
                } else {
                    dialog.setScript(script);
                }
                dialog.load(url);
                call.resolve();
            } catch (Exception e) {
                dialog = null;
                call.reject("The browser couldn't open.", e);
            }
        });
    }

    @PluginMethod
    public void post(PluginCall call) {
        final JSObject message = call.getObject("message");
        if (message == null) {
            call.reject("Nothing to send.");
            return;
        }
        final String json = message.toString();
        runOnUi(() -> {
            if (dialog != null) {
                dialog.post(json);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        final String reason = call.getString("reason", "app");
        runOnUi(() -> {
            if (dialog != null) {
                dialog.close(reason);
            }
            call.resolve();
        });
    }

    // RecipeBrowserDialog.Listener (always called on the main thread)

    @Override
    public void onBrowserMessage(JSObject message) {
        notifyListeners("message", message);
    }

    @Override
    public void onBrowserClosed(RecipeBrowserDialog which, String reason) {
        if (dialog == which) {
            dialog = null;
        }
        JSObject data = new JSObject();
        data.put("reason", reason);
        notifyListeners("closed", data);
    }

    // Lifecycle: pause the page (video, audio, timers) while the app is in the background.

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (dialog != null) {
            dialog.pause();
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (dialog != null) {
            dialog.resume();
        }
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        if (dialog != null) {
            dialog.dismissNow();
            dialog = null;
        }
    }

    private void runOnUi(Runnable r) {
        Activity activity = getActivity();
        if (activity == null) {
            r.run();
            return;
        }
        activity.runOnUiThread(r);
    }
}
