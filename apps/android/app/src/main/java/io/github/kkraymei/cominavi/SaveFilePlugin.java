package io.github.kkraymei.cominavi;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;

/** 用系统的「保存到…」对话框，把应用缓存里的一个文件存到用户选择的位置。不需要存储权限。 */
@CapacitorPlugin(name = "SaveFile")
public class SaveFilePlugin extends Plugin {

    @PluginMethod
    public void save(PluginCall call) {
        if (source(call) == null) {
            call.reject("文件不存在");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type", "application/octet-stream"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        try {
            startActivityForResult(call, intent, "onPicked");
        } catch (ActivityNotFoundException e) {
            call.reject("系统没有文件管理器", "NO_PICKER");
        }
    }

    @ActivityCallback
    private void onPicked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri target = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || target == null) {
            call.resolve(new JSObject().put("saved", false));
            return;
        }
        execute(() -> {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(target, "wt")) {
                if (out == null) throw new IOException("无法写入所选位置");
                Files.copy(source(call).toPath(), out);
                out.flush();
                call.resolve(new JSObject().put("saved", true));
            } catch (IOException | SecurityException e) {
                call.reject("文件没有保存成功", e);
            }
        });
    }

    /** 只接受缓存目录下的文件名，不接受路径 */
    private File source(PluginCall call) {
        String name = call.getString("name", "");
        File file = new File(getContext().getCacheDir(), name);
        return !name.isEmpty() && name.equals(file.getName()) && file.isFile() ? file : null;
    }
}
