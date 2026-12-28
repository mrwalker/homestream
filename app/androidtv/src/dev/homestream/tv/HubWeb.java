package dev.homestream.tv;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Color;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * The WebView both the app and the screensaver show: the Samsung TV app's page
 * (app/tizen/src), packaged in assets/ with this build's config.js.
 */
final class HubWeb {
  private HubWeb() {}

  @SuppressLint("SetJavaScriptEnabled")
  static WebView create(Context context) {
    WebView web = new WebView(context);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);   // the last stream and the chosen view, shared by app and screensaver
    s.setAllowFileAccess(true);
    // The page is a file:// page that fetches the hub with the Access token headers. The hub
    // sends no CORS headers, so let the packaged page reach it (as Tizen does for its apps).
    s.setAllowFileAccessFromFileURLs(true);
    s.setAllowUniversalAccessFromFileURLs(true);
    s.setCacheMode(WebSettings.LOAD_DEFAULT);
    web.setBackgroundColor(Color.BLACK);
    web.setLayerType(View.LAYER_TYPE_HARDWARE, null);
    // The page is laid out at 1920×1080 CSS pixels: scale it to the screen, whatever its density.
    int width = context.getResources().getDisplayMetrics().widthPixels;
    web.setInitialScale(Math.max(1, Math.round(100f * width / 1920)));
    web.setWebViewClient(new WebViewClient());
    web.loadUrl("file:///android_asset/index.html");
    return web;
  }
}
