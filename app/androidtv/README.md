# Google TV App and Screensaver

The hub on a Google TV or Android TV, as an app and as the TV's screensaver. It is the
[Samsung TV app](../tizen/README.md)'s page (`app/tizen/src`) in a WebView, so it draws every
card the same way: the clock and today, photos whole over a blurred copy, trips with their
leaderboard, the grocery list, pet, house and bird portraits, and every other card's glance.

By default it shows three album photos between every other card (`outputs.android-tv.stream`
in `family.yaml` changes that).

- **As the screensaver** it comes on when the TV has been idle for its screensaver time
  (10 minutes by default). Any button wakes the TV.
- **As an app** (Family Hub in the TV's apps), **left and right** switch between the whole
  family and each person, **OK** refreshes, and **Back** closes it. The app keeps the
  screensaver from coming on while it's open. The screensaver shows the view last chosen in the app.
- It refreshes every 5 minutes. **Offline**, it keeps showing the last stream it got.

It's installed over `adb` with USB debugging on, so it's private to your TVs and never goes
through the Play Store. Google TV's settings list only Google's screensavers (Ambient mode),
so `--screensaver` chooses this one directly.

## Before you start: one-time setup on your computer

1. **Tools:** a JDK (17 or later), the Android SDK's build-tools and a platform, and adb. No
   Gradle or Android Studio. On a Mac:
   ```bash
   brew install openjdk@17
   brew install --cask android-commandlinetools android-platform-tools
   JAVA_HOME=/opt/homebrew/opt/openjdk@17 sdkmanager \
     --sdk_root=/opt/homebrew/share/android-commandlinetools "platforms;android-34" "build-tools;34.0.0"
   ```
   `build.sh` finds the SDK there or in `~/Library/Android/sdk`; otherwise set `ANDROID_SDK_ROOT`.
2. **Settings file.** Create `~/.config/family-hub/androidtv.env` (or set `FAMILY_HUB_ANDROIDTV_ENV`):
   ```bash
   HUB_URL=https://hub.example.com
   HUB_VIEW=family                   # or a member id
   CF_ACCESS_CLIENT_ID=….access      # a service token for the TVs, in the Hub Screens policy
   CF_ACCESS_CLIENT_SECRET=…
   ANDROID_TVS="192.168.1.50"        # every TV to install on
   ```
   Give the TVs their own service token, as with any screen. See
   [Giving a screen its key](../../docs/outputs.md#giving-a-screen-its-key).

The first build makes a signing key at `~/.config/family-hub/androidtv.keystore`. Keep it:
Android only updates an app signed with the same key, so a new key means uninstalling first.

## Each TV: USB debugging

1. **Settings → System → About**, then press OK on **Android TV OS build** seven times.
2. **Settings → System → Developer options**: turn on **USB debugging**.
3. Find the TV's IP address (**Settings → Network & Internet**, then the network), or list the
   Google TVs nearby with `./build.sh --find`.
4. The first install asks on the TV to **allow USB debugging**: tick **Always allow from this
   computer** and choose **Allow**.

## Install

```bash
./build.sh --screensaver                 # every TV in ANDROID_TVS: install, and make it the screensaver
./build.sh --screensaver 192.168.1.50    # just this one
./build.sh --install                     # install and open the app, leaving the screensaver alone
```

Build with `./build.sh` alone for `build/FamilyHub.apk`. Both installs put the app in the
TV's apps. `build.sh` puts the hub URL and token inside the APK, so keep `build/` private.
It's gitignored.

To go back to Google's screensaver, choose one in **Settings → System → Ambient mode**.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `couldn't connect` | USB debugging must be on, and the TV must have allowed this computer. Port 5555 is only open while USB debugging is on. |
| "The hub didn't accept this TV's service token" | Check the token in `androidtv.env`, that it's in the Hub Screens policy, and rebuild. |
| The screensaver went back to Google's | Opening Ambient mode settings can reset it. Run `./build.sh --screensaver` again. |
| The clock is an hour or two off | The page uses the TV's time zone. A TV brought on a trip keeps its home zone: change it in **Settings → System → Date & time**. |

## Developing

`src/` is the Android side: `HubWeb.java` (the WebView, scaled so the 1920×1080 page fills
the screen), `MainActivity.java` (the app) and `HubDream.java` (the screensaver), with
`AndroidManifest.xml`. `build.sh` packages `../tizen/src`'s page with a generated `config.js`
(the hub URL, view, token and `output: "android-tv"`), then compiles and signs with the SDK's
`aapt2`, `javac`, `d8` and `apksigner`.

- `./build.sh --screenshot <IP>` saves what the TV shows to `build/screenshot.png`.
- Starting the screensaver on demand needs root, so to watch it, shorten the TV's idle time:
  `adb shell settings put system screen_off_timeout 30000`, then put it back (`600000` is 10 minutes).
