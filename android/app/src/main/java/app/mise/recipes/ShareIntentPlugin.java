package app.mise.recipes;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives text and links shared to Mise from other apps ("Share" -> "Mise" in Chrome,
 * Instagram, TikTok, Pinterest, YouTube...). The matching ACTION_SEND text/plain
 * intent-filter is declared on MainActivity in AndroidManifest.xml.
 *
 * JavaScript side: src/lib/platform.ts -> onSharedContent().
 *   - Cold start (app launched by the share): the payload is held until JS calls getSharedText().
 *   - Warm start (app already running, launchMode=singleTask): the payload is emitted as a
 *     "shareReceived" event; if nobody is listening yet it is held for getSharedText() instead.
 *
 * Deliberately tiny and dependency-free (only the core Capacitor plugin API) so it compiles
 * without surprises. Registered in MainActivity.onCreate().
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    private static final String EVENT = "shareReceived";

    /** A share that arrived while no JS listener was attached. Read once by getSharedText(). */
    private JSObject pending = null;

    /** Capacitor delivers the launch intent through both load() and handleOnNewIntent(); handle it once. */
    private Intent lastHandled = null;

    @Override
    public void load() {
        // Cold start: the activity was launched by the share sheet.
        handleIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        // Warm start: the running activity received a new share (BridgeActivity.onNewIntent).
        super.handleOnNewIntent(intent);
        handleIntent(intent);
    }

    private synchronized void handleIntent(Intent intent) {
        if (intent == null || intent == lastHandled) {
            return;
        }
        if (!Intent.ACTION_SEND.equals(intent.getAction())) {
            return;
        }
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) {
            return;
        }
        lastHandled = intent;

        JSObject data = new JSObject();
        try {
            String text = asString(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
            String title = asString(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT));
            if (title == null) {
                title = asString(intent.getCharSequenceExtra(Intent.EXTRA_TITLE));
            }
            if (text == null && title == null) {
                return;
            }
            if (text != null) {
                data.put("text", text);
            }
            if (title != null) {
                data.put("title", title);
            }
        } catch (Exception e) {
            // Malformed extras from the sending app: ignore the share rather than crash.
            return;
        }

        if (hasListeners(EVENT)) {
            notifyListeners(EVENT, data);
        } else {
            pending = data;
        }
    }

    private static String asString(CharSequence value) {
        if (value == null) {
            return null;
        }
        String s = value.toString().trim();
        return s.isEmpty() ? null : s;
    }

    /** Resolves with { text?, title? } of a share that has not been delivered yet, or {} if none. */
    @PluginMethod
    public void getSharedText(PluginCall call) {
        JSObject result;
        synchronized (this) {
            result = pending != null ? pending : new JSObject();
            pending = null;
        }
        call.resolve(result);
    }
}
