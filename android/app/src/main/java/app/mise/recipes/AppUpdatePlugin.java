package app.mise.recipes;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app updates: downloads a new Mise.apk from the GitHub release and hands it to Android's package
 * installer. Every build is signed with the same key, so the installer updates the app in place and
 * keeps its data. JavaScript side: src/lib/updates.ts.
 *
 *   canInstall()          may this app ask to install packages (Android 8+: "Install unknown apps" for Igloo Eats)
 *   openInstallSettings() opens that setting for Igloo Eats
 *   download({ url })     downloads to the cache, emitting "progress" { received, total }; resolves { path, size }
 *   install({ path })     opens the system installer for a downloaded APK
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private static final String UPDATE_FILE = "Mise-update.apk";
    private static final int MAX_REDIRECTS = 6;

    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("value", canRequestInstalls());
        call.resolve(ret);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        try {
            Context ctx = getContext();
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + ctx.getPackageName()));
            } else {
                intent = new Intent(Settings.ACTION_SECURITY_SETTINGS);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the setting.", e);
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) {
            call.reject("Updates are only downloaded over https.");
            return;
        }
        final File dir = new File(getContext().getCacheDir(), "updates");
        new Thread(() -> {
            File out = new File(dir, UPDATE_FILE);
            File part = new File(dir, UPDATE_FILE + ".part");
            HttpURLConnection conn = null;
            try {
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new Exception("no space for the download");
                }
                conn = open(url);
                long total = conn.getContentLengthLong();
                long received = 0;
                long lastEmit = 0;
                byte[] buf = new byte[64 * 1024];
                try (InputStream in = conn.getInputStream(); OutputStream os = new FileOutputStream(part)) {
                    int n;
                    while ((n = in.read(buf)) != -1) {
                        os.write(buf, 0, n);
                        received += n;
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 120) {
                            lastEmit = now;
                            emitProgress(received, total);
                        }
                    }
                }
                if (total > 0 && received != total) {
                    throw new Exception("the download was cut short");
                }
                emitProgress(received, total);
                if (out.exists() && !out.delete()) {
                    throw new Exception("could not replace the old download");
                }
                if (!part.renameTo(out)) {
                    throw new Exception("could not save the download");
                }
                JSObject ret = new JSObject();
                ret.put("path", out.getAbsolutePath());
                ret.put("size", received);
                call.resolve(ret);
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                part.delete();
                call.reject("The update could not be downloaded (" + e.getMessage() + ").", e);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        }, "mise-update-download").start();
    }

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null) {
            call.reject("Nothing to install.");
            return;
        }
        try {
            Context ctx = getContext();
            File file = new File(path);
            File updates = new File(ctx.getCacheDir(), "updates");
            if (!file.exists() || !file.getCanonicalPath().startsWith(updates.getCanonicalPath())) {
                call.reject("The downloaded update is missing. Try again.");
                return;
            }
            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the installer.", e);
        }
    }

    private boolean canRequestInstalls() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return true;
        }
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void emitProgress(long received, long total) {
        JSObject data = new JSObject();
        data.put("received", received);
        data.put("total", total);
        notifyListeners("progress", data);
    }

    /** Opens a GET connection, following redirects by hand (GitHub sends release downloads to its CDN). */
    private static HttpURLConnection open(String start) throws Exception {
        String current = start;
        for (int i = 0; i <= MAX_REDIRECTS; i++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(30000);
            conn.setRequestProperty("User-Agent", "IglooEats-Updater");
            conn.setRequestProperty("Accept", "application/octet-stream");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                if (location == null) {
                    throw new Exception("redirect without a location");
                }
                URL next = new URL(new URL(current), location);
                if (!"https".equals(next.getProtocol())) {
                    throw new Exception("insecure redirect");
                }
                current = next.toString();
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("HTTP " + code);
            }
            return conn;
        }
        throw new Exception("too many redirects");
    }
}
