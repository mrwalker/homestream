package dev.homestream.tv;

import android.service.dreams.DreamService;
import android.webkit.WebView;

/** The screensaver: the same page as the app. Any button wakes the TV. */
public class HubDream extends DreamService {
  private WebView web;

  @Override
  public void onAttachedToWindow() {
    super.onAttachedToWindow();
    setInteractive(false);
    setFullscreen(true);
    setScreenBright(true);
    web = HubWeb.create(this);
    setContentView(web);
  }

  @Override
  public void onDetachedFromWindow() {
    if (web != null) { web.destroy(); web = null; }
    super.onDetachedFromWindow();
  }
}
