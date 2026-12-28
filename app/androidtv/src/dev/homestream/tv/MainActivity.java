package dev.homestream.tv;

import android.app.Activity;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.WebView;

/** The app: the hub full screen. Left/Right switch whose hub, OK refreshes, Back closes. */
public class MainActivity extends Activity {
  private WebView web;

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    // Keep the TV's own screensaver from covering the hub while the app is open.
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    web = HubWeb.create(this);
    setContentView(web);
    web.requestFocus();
  }

  @Override
  protected void onResume() { super.onResume(); web.onResume(); }

  @Override
  protected void onPause() { web.onPause(); super.onPause(); }

  @Override
  protected void onDestroy() {
    if (web != null) web.destroy();
    super.onDestroy();
  }
}
