package app.mise.recipes;

import android.content.ContentResolver;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives text, links and images shared to Igloo Eats from other apps ("Share" -> "Igloo Eats" in Chrome,
 * Instagram, TikTok, Pinterest, YouTube, Photos...). The matching ACTION_SEND text/plain and image/*
 * intent-filters are declared on MainActivity in AndroidManifest.xml.
 *
 * Images (a screenshot of a recipe post, a photo of a cookbook page) are downscaled to at most
 * MAX_SIDE px, upright, and handed over as a JPEG data URL in "image". Decoding runs off the main thread.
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

    /** Long side of a shared image as handed to JS: the size Claude reads best, small enough for the bridge. */
    private static final int MAX_SIDE = 1568;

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
        if (type == null) {
            return;
        }
        if (type.startsWith("image/")) {
            lastHandled = intent;
            handleImage(intent);
            return;
        }
        if (!type.startsWith("text/")) {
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

        deliver(data);
    }

    private synchronized void deliver(JSObject data) {
        if (hasListeners(EVENT)) {
            notifyListeners(EVENT, data);
        } else {
            pending = data;
        }
    }

    @SuppressWarnings("deprecation")
    private void handleImage(Intent intent) {
        final Uri uri;
        final String text;
        try {
            uri = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            text = asString(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
        } catch (Exception e) {
            return;
        }
        if (uri == null) {
            return;
        }
        final ContentResolver resolver = getContext().getContentResolver();
        new Thread(() -> {
            String dataUrl = null;
            try {
                dataUrl = readImage(resolver, uri);
            } catch (Throwable e) {
                // Unreadable or huge image: fall through and deliver the text alone, if any.
            }
            if (dataUrl == null && text == null) {
                return;
            }
            JSObject data = new JSObject();
            if (dataUrl != null) {
                data.put("image", dataUrl);
            }
            if (text != null) {
                data.put("text", text);
            }
            deliver(data);
        }, "mise-share-image").start();
    }

    /** Decodes, downscales and rotates upright; returns a JPEG data URL or null. */
    private static String readImage(ContentResolver resolver, Uri uri) throws Exception {
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                return null;
            }
            BitmapFactory.decodeStream(in, null, bounds);
        }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
            return null;
        }
        int sample = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= MAX_SIDE) {
            sample *= 2;
        }
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap bitmap;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                return null;
            }
            bitmap = BitmapFactory.decodeStream(in, null, opts);
        }
        if (bitmap == null) {
            return null;
        }

        int rotation = 0;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in != null) {
                int o = new ExifInterface(in).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
                if (o == ExifInterface.ORIENTATION_ROTATE_90) rotation = 90;
                else if (o == ExifInterface.ORIENTATION_ROTATE_180) rotation = 180;
                else if (o == ExifInterface.ORIENTATION_ROTATE_270) rotation = 270;
            }
        } catch (Exception e) {
            rotation = 0;
        }

        float scale = Math.min(1f, (float) MAX_SIDE / Math.max(bitmap.getWidth(), bitmap.getHeight()));
        if (scale < 1f || rotation != 0) {
            Matrix m = new Matrix();
            m.postScale(scale, scale);
            m.postRotate(rotation);
            Bitmap out = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), m, true);
            if (out != bitmap) {
                bitmap.recycle();
                bitmap = out;
            }
        }

        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        bitmap.compress(Bitmap.CompressFormat.JPEG, 85, bytes);
        bitmap.recycle();
        return "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
    }

    private static String asString(CharSequence value) {
        if (value == null) {
            return null;
        }
        String s = value.toString().trim();
        return s.isEmpty() ? null : s;
    }

    /** Resolves with { text?, title?, image? } of a share that has not been delivered yet, or {} if none. */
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
