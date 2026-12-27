package com.notespace.app;

import android.app.UiModeManager;
import android.content.Context;
import android.os.Build;
import androidx.appcompat.app.AppCompatDelegate;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Follows the app's own dark/light switch, so the splash screen and system bars match the page. */
@CapacitorPlugin(name = "AppTheme")
public class AppTheme extends Plugin {

    private static final String PREFS = "theme";

    /** The app is dark until the switch says otherwise. */
    static void restore(Context context) {
        apply(context, context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("dark", true));
    }

    private static void apply(Context context, boolean dark) {
        AppCompatDelegate.setDefaultNightMode(dark ? AppCompatDelegate.MODE_NIGHT_YES : AppCompatDelegate.MODE_NIGHT_NO);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            // Android remembers this one and uses it for the next splash screen
            context
                .getSystemService(UiModeManager.class)
                .setApplicationNightMode(dark ? UiModeManager.MODE_NIGHT_YES : UiModeManager.MODE_NIGHT_NO);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", true));
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("dark", dark).apply();
        getActivity().runOnUiThread(() -> {
            apply(getContext(), dark);
            call.resolve();
        });
    }
}
