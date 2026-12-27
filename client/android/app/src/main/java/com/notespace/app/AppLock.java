package com.notespace.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricManager.Authenticators;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Locks the app with the phone's own fingerprint, face or screen PIN. */
@CapacitorPlugin(name = "AppLock")
public class AppLock extends Plugin {

    private static final int ALLOWED = Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL;

    private boolean locked;
    private boolean prompting = false;
    private long awaySince = -1;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences("lock", Context.MODE_PRIVATE);
    }

    private boolean available() {
        return BiometricManager.from(getContext()).canAuthenticate(ALLOWED) == BiometricManager.BIOMETRIC_SUCCESS;
    }

    // On unless switched off. A phone without a screen lock has nothing to check with.
    private boolean enabled() {
        return available() && prefs().getBoolean("enabled", true);
    }

    @Override
    public void load() {
        locked = enabled();
        hideInRecents();
    }

    private void hideInRecents() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) getActivity().setRecentsScreenshotEnabled(!enabled());
    }

    private JSObject state() {
        return new JSObject()
            .put("kind", "device")
            .put("available", available())
            .put("enabled", enabled())
            .put("locked", locked && enabled())
            .put("minutes", prefs().getInt("minutes", 5));
    }

    @Override
    protected void handleOnPause() {
        // The phone's PIN screen also pauses the app; that is not leaving it
        if (!prompting && awaySince < 0) awaySince = SystemClock.elapsedRealtime();
    }

    @Override
    protected void handleOnResume() {
        long away = awaySince < 0 ? -1 : SystemClock.elapsedRealtime() - awaySince;
        awaySince = -1;
        if (away >= prefs().getInt("minutes", 5) * 60000L && enabled()) {
            locked = true;
            bridge.triggerWindowJSEvent("app:lock");
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(state());
    }

    @PluginMethod
    public void now(PluginCall call) {
        locked = enabled();
        call.resolve(state());
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        ask(call, "Unlock Notespace", () -> locked = false);
    }

    /** Switching the lock off, or making it slower, needs the fingerprint too. */
    @PluginMethod
    public void configure(PluginCall call) {
        ask(
            call,
            "Change the app lock",
            () -> {
                SharedPreferences.Editor edit = prefs().edit();
                if (call.getData().has("enabled")) edit.putBoolean("enabled", Boolean.TRUE.equals(call.getBoolean("enabled")));
                if (call.getData().has("minutes")) edit.putInt("minutes", call.getInt("minutes", 5));
                edit.apply();
                locked = false;
                hideInRecents();
            }
        );
    }

    private void ask(PluginCall call, String title, Runnable onSuccess) {
        if (!available()) {
            call.resolve(state());
            return;
        }
        getActivity().runOnUiThread(() -> {
            prompting = true;
            BiometricPrompt.AuthenticationCallback answer = new BiometricPrompt.AuthenticationCallback() {
                @Override
                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                    prompting = false;
                    onSuccess.run();
                    call.resolve(state());
                }

                @Override
                public void onAuthenticationError(int code, @NonNull CharSequence message) {
                    prompting = false;
                    boolean cancelled =
                        code == BiometricPrompt.ERROR_USER_CANCELED ||
                        code == BiometricPrompt.ERROR_CANCELED ||
                        code == BiometricPrompt.ERROR_NEGATIVE_BUTTON;
                    call.resolve(state().put("error", cancelled ? "Not unlocked. Try again when you are ready." : message.toString()));
                }
            };
            new BiometricPrompt(getActivity(), ContextCompat.getMainExecutor(getContext()), answer).authenticate(
                new BiometricPrompt.PromptInfo.Builder().setTitle(title).setAllowedAuthenticators(ALLOWED).build()
            );
        });
    }
}
