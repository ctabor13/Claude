package app.mise.recipes;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.PluginHandle;
import io.capawesome.capacitorjs.plugins.firebase.messaging.FirebaseMessagingPlugin;
import io.capawesome.capacitorjs.plugins.firebase.messaging.classes.events.NotificationActionPerformedEvent;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate() builds the bridge.
        // ShareIntentPlugin hands text/links shared from other apps to the web app.
        registerPlugin(ShareIntentPlugin.class);
        // AppUpdatePlugin downloads new builds from the GitHub release and opens the system installer.
        registerPlugin(AppUpdatePlugin.class);
        // RecipeBrowserPlugin: the in-app recipe browser with the "Import recipe" overlay (src/lib/browser.ts).
        registerPlugin(RecipeBrowserPlugin.class);
        // NotifySettingsPlugin: opens Android's notification settings for the app (src/lib/cloud/push).
        registerPlugin(NotifySettingsPlugin.class);
        super.onCreate(savedInstanceState);
        forwardNotificationTap();
    }

    /**
     * A notification tapped while the app was closed starts it with the message in the launch intent. The messaging
     * plugin only hears about taps on a running app (onNewIntent), so this hands it the launch one; the plugin keeps
     * the event until the web app's listener is added (src/lib/cloud/push initPush).
     */
    private void forwardNotificationTap() {
        Bundle extras = getIntent() != null ? getIntent().getExtras() : null;
        if (extras == null || !extras.containsKey("google.message_id")) return;
        try {
            PluginHandle handle = getBridge().getPlugin("FirebaseMessaging");
            if (handle != null && handle.getInstance() instanceof FirebaseMessagingPlugin) {
                ((FirebaseMessagingPlugin) handle.getInstance()).notifyNotificationActionPerformedListeners(new NotificationActionPerformedEvent(extras));
            }
        } catch (Exception ignored) {
            // The app still opens; it just doesn't jump to the chat.
        }
    }
}
