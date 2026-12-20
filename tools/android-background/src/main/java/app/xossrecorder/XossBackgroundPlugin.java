package app.xossrecorder;

import android.content.Intent;
import android.os.Build;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "XossBackground")
public class XossBackgroundPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        Intent intent = new Intent(getContext(), XossBackgroundService.class);
        intent.putExtra("title", call.getString("title", "XOSS Pro está grabando"));
        intent.putExtra("content", call.getString("content", "Grabación activa en segundo plano."));
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                getContext().startForegroundService(intent);
            } else {
                getContext().startService(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo iniciar el servicio en segundo plano: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().stopService(new Intent(getContext(), XossBackgroundService.class));
            call.resolve();
        } catch (Exception e) {
            call.reject("No se pudo detener el servicio: " + e.getMessage(), e);
        }
    }
}
