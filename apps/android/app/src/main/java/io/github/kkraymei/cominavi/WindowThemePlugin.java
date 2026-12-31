package io.github.kkraymei.cominavi;

import android.content.res.Configuration;
import android.graphics.Color;
import android.view.View;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 窗口底色跟随 App 内选择的配色，而不是只看系统的深色模式。
 * 图标深浅由 Capacitor 的 SystemBars 设置；它会在旋转、切换深色模式时按系统主题重置底色，所以之后要再设一次。
 */
@CapacitorPlugin(name = "WindowTheme")
public class WindowThemePlugin extends Plugin {

    private Integer background;

    @PluginMethod
    public void apply(PluginCall call) {
        background = Color.parseColor(Boolean.TRUE.equals(call.getBoolean("dark", false)) ? "#1C1C1E" : "#F2F2F7");
        getActivity().runOnUiThread(this::paint);
        call.resolve();
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        // 各插件收到回调的先后不固定，多排一次队以确保在 SystemBars 之后
        View decor = getActivity().getWindow().getDecorView();
        decor.post(() -> decor.post(this::paint));
    }

    private void paint() {
        if (background == null) return;
        View decor = getActivity().getWindow().getDecorView();
        decor.setBackgroundColor(background);
    }
}
