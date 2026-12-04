package app.mise.recipes;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before super.onCreate() builds the bridge.
        // ShareIntentPlugin hands text/links shared from other apps to the web app.
        registerPlugin(ShareIntentPlugin.class);
        // AppUpdatePlugin downloads new builds from the GitHub release and opens the system installer.
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
