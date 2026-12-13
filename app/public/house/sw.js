/* The house app's offline shell: the trip apps' service worker core
 * (../trip-app/sw-core.js), scoped to /house/. app/build.mjs replaces the version with
 * one for each build, so phones pick up a new app after a deploy. The records aren't
 * cached here: app.js keeps the last ones in localStorage.
 */
self.TRIP_SW = {
  version: "hub-house-v0",
  assets: ["./", "app.js", "app.css", "icon-180.png", "icon-192.png"],
};
importScripts("../trip-app/sw-core.js");
