from pathlib import Path
import shutil, re

root = Path("android/app/src/main")
java_src = Path("tools/android-background/src/main/java/app/xossrecorder")
java_dst = root / "java/app/xossrecorder"
java_dst.mkdir(parents=True, exist_ok=True)
for name in ("XossBackgroundPlugin.java", "XossBackgroundService.java"):
    shutil.copy2(java_src / name, java_dst / name)

activity = java_dst / "MainActivity.java"
if not activity.exists():
    activity.write_text("""package app.xossrecorder;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
  @Override
  public void onCreate(Bundle savedInstanceState) {
    registerPlugin(XossBackgroundPlugin.class);
    super.onCreate(savedInstanceState);
  }
}
""")
else:
    text = activity.read_text()
    if "XossBackgroundPlugin" not in text:
        text = text.replace("public class MainActivity extends BridgeActivity {",
                            "public class MainActivity extends BridgeActivity {\n  @Override public void onCreate(Bundle savedInstanceState) {\n    registerPlugin(XossBackgroundPlugin.class);\n    super.onCreate(savedInstanceState);\n  }")
        if "import android.os.Bundle;" not in text:
            text = text.replace("package app.xossrecorder;", "package app.xossrecorder;\nimport android.os.Bundle;")
        activity.write_text(text)

manifest = root / "AndroidManifest.xml"
text = manifest.read_text()
for permission in (
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE" />',
    '<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />',
):
    if permission.split('"')[1] not in text:
        text = text.replace("<application", permission + "\n    <application", 1)
service = '<service android:name=".XossBackgroundService" android:exported="false" android:foregroundServiceType="connectedDevice" />'
if "XossBackgroundService" not in text:
    text = text.replace("</application>", "        " + service + "\n    </application>")
manifest.write_text(text)
print("Native XOSS background service installed.")
