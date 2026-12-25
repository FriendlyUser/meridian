package io.github.friendlyuser.meridian;

import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens the single allowlisted public repository URL in the device's browser.
 * WebView navigation is blocked by server.allowNavigation: [], so window.open
 * cannot be used on Android. The app itself makes no network request; the
 * browser handles the link only when the person taps "Open repository".
 */
@CapacitorPlugin(name = "About")
public class AboutPlugin extends Plugin {
    private static final String REPOSITORY_URL = "https://github.com/FriendlyUser/meridian";

    @PluginMethod
    public void openUrl(PluginCall call) {
        String url = call.getString("url");
        if (!REPOSITORY_URL.equals(url)) {
            call.reject("Only the Meridian repository URL is allowed.");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not open the browser.", e);
        }
    }
}
