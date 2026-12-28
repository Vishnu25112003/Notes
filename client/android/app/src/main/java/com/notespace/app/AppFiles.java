package com.notespace.app;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

/** Hands an exported note to Android's share sheet: save to files or Drive, print, or send. */
@CapacitorPlugin(name = "AppFiles")
public class AppFiles extends Plugin {

    @PluginMethod
    public void share(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), "export");
            dir.mkdirs();
            // The other app may still be reading the last one, so it is only removed at the next export
            for (File old : dir.listFiles()) old.delete();
            File file = new File(dir, new File(call.getString("name", "note")).getName());
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent send = new Intent(Intent.ACTION_SEND)
                .setType(call.getString("type", "application/octet-stream"))
                .putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(file.getName(), uri));
            getActivity().startActivity(Intent.createChooser(send, file.getName()));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not export the file", e);
        }
    }
}
