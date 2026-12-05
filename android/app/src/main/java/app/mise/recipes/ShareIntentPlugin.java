package app.mise.recipes;

import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Receives what other apps hand to Igloo Eats: the share sheet ("Share" -> "Igloo Eats" in Chrome, Instagram,
 * TikTok, Photos, Files, Gmail...) and "Open with". The matching intent-filters are declared on MainActivity in
 * AndroidManifest.xml.
 *
 *  - Text and links (ACTION_SEND with text): handed over as { text, title }.
 *  - One image (ACTION_SEND image/*): downscaled to at most MAX_SIDE px, upright, and handed over as a JPEG data
 *    URL in "image". Decoding runs off the main thread.
 *  - Files (ACTION_SEND of any other type with a stream, ACTION_SEND_MULTIPLE of any type including several
 *    images, and ACTION_VIEW of a content:// or file:// document): each one is copied into the app's cache
 *    (cache/shared/) with its display name, and handed over as
 *    { files: [{ name, type, path, size }], text?, title? }, where path is an absolute file path. JavaScript reads
 *    the bytes itself (fetch(Capacitor.convertFileSrc(path))), so big files never cross the bridge as base64.
 *    Copies older than a day are deleted the next time something is shared.
 *
 * JavaScript side: src/lib/platform.ts -> onSharedContent().
 *   - Cold start (app launched by the share): the payload is held until JS calls getSharedText().
 *   - Warm start (app already running, launchMode=singleTask): the payload is emitted as a
 *     "shareReceived" event; if nobody is listening yet it is held for getSharedText() instead.
 *
 * Also writeTempImage({ data, type }) -> { path }: saves a base64 image to the cache and returns its file:// URI,
 * for on-device text recognition (src/lib/ocr.ts), which reads images from files.
 *
 * Deliberately small and dependency-free (only the core Capacitor plugin API) so it compiles
 * without surprises. Registered in MainActivity.onCreate().
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {

    private static final String EVENT = "shareReceived";

    /** Long side of a shared image as handed to JS: the size Claude reads best, small enough for the bridge. */
    private static final int MAX_SIDE = 1568;

    /** Shared files: where the copies go, and how much is copied at most. */
    private static final String SHARED_DIR = "shared";
    private static final String OCR_DIR = "ocr";
    private static final long MAX_FILE_BYTES = 150L * 1024 * 1024;
    private static final long MAX_TOTAL_BYTES = 400L * 1024 * 1024;
    private static final int MAX_FILES = 50;
    private static final long KEEP_MS = 24L * 60 * 60 * 1000;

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
        String action = intent.getAction();
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            List<Uri> uris = streamsOf(intent);
            if (!uris.isEmpty()) {
                lastHandled = intent;
                handleFiles(intent, uris);
            }
            return;
        }
        if (Intent.ACTION_VIEW.equals(action)) {
            // "Open with": a document from a file manager, a download, an attachment.
            Uri data = intent.getData();
            String scheme = data != null ? data.getScheme() : null;
            if ("content".equals(scheme) || "file".equals(scheme)) {
                lastHandled = intent;
                List<Uri> one = new ArrayList<>();
                one.add(data);
                handleFiles(intent, one);
            }
            return;
        }
        if (!Intent.ACTION_SEND.equals(action)) {
            return;
        }
        String type = intent.getType();
        if (type != null && type.startsWith("image/")) {
            lastHandled = intent;
            handleImage(intent);
            return;
        }
        if (type != null && type.startsWith("text/") && hasText(intent)) {
            lastHandled = intent;
            handleText(intent);
            return;
        }
        // Any other single file (a PDF, a Word document, a .txt or .html file shared as a file, an export...).
        Uri stream = streamOf(intent);
        if (stream != null) {
            lastHandled = intent;
            List<Uri> one = new ArrayList<>();
            one.add(stream);
            handleFiles(intent, one);
        }
    }

    private static boolean hasText(Intent intent) {
        try {
            return asString(intent.getCharSequenceExtra(Intent.EXTRA_TEXT)) != null
                || asString(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)) != null
                || asString(intent.getCharSequenceExtra(Intent.EXTRA_TITLE)) != null;
        } catch (Exception e) {
            return false;
        }
    }

    private void handleText(Intent intent) {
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
    private static Uri streamOf(Intent intent) {
        try {
            Object extra = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            return extra instanceof Uri ? (Uri) extra : null;
        } catch (Exception e) {
            return null;
        }
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> streamsOf(Intent intent) {
        List<Uri> out = new ArrayList<>();
        try {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) {
                for (Object u : list) {
                    if (u instanceof Uri) {
                        out.add((Uri) u);
                    }
                }
            }
        } catch (Exception e) {
            // fall through to a single stream
        }
        if (out.isEmpty()) {
            Uri one = streamOf(intent);
            if (one != null) {
                out.add(one);
            }
        }
        return out;
    }

    /* ------------------------------------------------------------------------------------------- files */

    private void handleFiles(Intent intent, final List<Uri> uris) {
        String text = null;
        String title = null;
        try {
            text = asString(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
            title = asString(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT));
        } catch (Exception e) {
            // extras are optional
        }
        final String sharedText = text;
        final String sharedTitle = title;
        final String intentType = intent.getType();
        final ContentResolver resolver = getContext().getContentResolver();
        final File dir = new File(getContext().getCacheDir(), SHARED_DIR);
        // Copying can take a moment (a big PDF from a cloud drive): off the main thread.
        new Thread(() -> {
            JSArray files = new JSArray();
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) {
                    return;
                }
                prune(dir, KEEP_MS);
                long budget = MAX_TOTAL_BYTES;
                int index = 0;
                for (Uri uri : uris) {
                    if (index >= MAX_FILES || budget <= 0) {
                        break;
                    }
                    try {
                        JSObject file = copyToCache(resolver, uri, intentType, dir, index, Math.min(budget, MAX_FILE_BYTES));
                        if (file != null) {
                            files.put(file);
                            budget -= file.getLong("size");
                            index++;
                        }
                    } catch (Throwable e) {
                        // An unreadable or too-big file is skipped; the others still go through.
                    }
                }
            } catch (Throwable e) {
                // nothing copied
            }
            if (files.length() == 0 && sharedText == null) {
                return;
            }
            JSObject data = new JSObject();
            if (files.length() > 0) {
                data.put("files", files);
            }
            if (sharedText != null) {
                data.put("text", sharedText);
            }
            if (sharedTitle != null) {
                data.put("title", sharedTitle);
            }
            deliver(data);
        }, "mise-share-files").start();
    }

    /** Copies one shared document into dir; returns { name, type, path, size } or null when it can't be read. */
    private static JSObject copyToCache(ContentResolver resolver, Uri uri, String intentType, File dir, int index, long limit)
        throws Exception {
        String name = null;
        long declared = -1;
        if ("content".equals(uri.getScheme())) {
            try (Cursor c = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    int ni = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (ni >= 0 && !c.isNull(ni)) {
                        name = c.getString(ni);
                    }
                    int si = c.getColumnIndex(OpenableColumns.SIZE);
                    if (si >= 0 && !c.isNull(si)) {
                        declared = c.getLong(si);
                    }
                }
            } catch (Exception e) {
                // some providers refuse queries; the stream may still open
            }
        }
        if (declared > limit) {
            return null;
        }
        String type = null;
        try {
            type = resolver.getType(uri);
        } catch (Exception e) {
            type = null;
        }
        if (type == null || type.endsWith("/*")) {
            type = intentType != null && !intentType.endsWith("/*") ? intentType : "";
        }
        if (name == null || name.trim().isEmpty()) {
            name = uri.getLastPathSegment();
        }
        name = cleanName(name);
        if (name.indexOf('.') < 0 && !type.isEmpty()) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type);
            if (ext != null) {
                name = name + "." + ext;
            }
        }

        File out = new File(dir, System.currentTimeMillis() + "-" + index + "-" + name);
        long copied = 0;
        boolean ok = false;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) {
                return null;
            }
            try (OutputStream os = new FileOutputStream(out)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    copied += n;
                    if (copied > limit) {
                        return null;
                    }
                    os.write(buf, 0, n);
                }
            }
            ok = copied > 0;
        } finally {
            if (!ok) {
                //noinspection ResultOfMethodCallIgnored
                out.delete();
            }
        }
        JSObject file = new JSObject();
        file.put("name", name);
        file.put("type", type);
        file.put("path", out.getAbsolutePath());
        file.put("size", copied);
        return file;
    }

    /** A display name that is safe as a file name: no folders, no odd characters, not too long. */
    private static String cleanName(String raw) {
        String s = raw == null ? "" : raw;
        int slash = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if (slash >= 0) {
            s = s.substring(slash + 1);
        }
        s = s.replaceAll("[\\x00-\\x1f<>:\"|?*]", "_").trim();
        if (s.isEmpty() || s.equals(".") || s.equals("..")) {
            s = "shared-file";
        }
        if (s.length() > 120) {
            int dot = s.lastIndexOf('.');
            String ext = dot > 0 && s.length() - dot <= 16 ? s.substring(dot) : "";
            s = s.substring(0, 120 - ext.length()) + ext;
        }
        return s;
    }

    /** Deletes files in dir older than maxAge. */
    private static void prune(File dir, long maxAge) {
        File[] old = dir.listFiles();
        if (old == null) {
            return;
        }
        long now = System.currentTimeMillis();
        for (File f : old) {
            if (f.isFile() && now - f.lastModified() > maxAge) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    /* ------------------------------------------------------------------------------------------ images */

    private void handleImage(Intent intent) {
        final Uri uri;
        final String text;
        try {
            uri = streamOf(intent);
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

    /** Resolves with { text?, title?, image?, files? } of a share that has not been delivered yet, or {} if none. */
    @PluginMethod
    public void getSharedText(PluginCall call) {
        JSObject result;
        synchronized (this) {
            result = pending != null ? pending : new JSObject();
            pending = null;
        }
        call.resolve(result);
    }

    /**
     * Saves an image (base64 in "data", MIME type in "type") to the cache for on-device text recognition and resolves
     * with { path } as a file:// URI. Images older than an hour are cleared first.
     */
    @PluginMethod
    public void writeTempImage(PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) {
            call.reject("No image data");
            return;
        }
        String type = call.getString("type", "image/jpeg");
        String ext = type != null && type.contains("png") ? "png" : type != null && type.contains("webp") ? "webp" : "jpg";
        try {
            int comma = data.startsWith("data:") ? data.indexOf(',') : -1;
            byte[] bytes = Base64.decode(comma >= 0 ? data.substring(comma + 1) : data, Base64.DEFAULT);
            File dir = new File(getContext().getCacheDir(), OCR_DIR);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                call.reject("No cache folder");
                return;
            }
            prune(dir, 60L * 60 * 1000);
            File out = new File(dir, "page-" + System.currentTimeMillis() + "-" + Math.abs(bytes.length % 100000) + "." + ext);
            try (OutputStream os = new FileOutputStream(out)) {
                os.write(bytes);
            }
            JSObject result = new JSObject();
            result.put("path", Uri.fromFile(out).toString());
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Couldn't save the image", e);
        }
    }
}
