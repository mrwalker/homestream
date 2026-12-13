/* The vehicles app's offline shell: the trip apps' service worker core
 * (../trip-app/sw-core.js), scoped to /vehicles/. app/build.mjs copies in the house app's
 * app.js and app.css and replaces the version with one for each build, so phones pick up
 * a new app after a deploy. The records aren't cached here: app.js keeps the last ones
 * in localStorage.
 */
self.TRIP_SW = {
  version: "hub-vehicles-v0",
  assets: ["./", "app.js", "app.css", "icon-180.png", "icon-192.png"],
};
importScripts("../trip-app/sw-core.js");
