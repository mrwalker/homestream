#!/bin/bash
# Builds the Family Hub app and screensaver for Google TV / Android TV and, optionally, installs it.
#
#   ./build.sh                       build build/FamilyHub.apk
#   ./build.sh --install [IP …]      build, install on each TV and open the app
#                                    (default: every TV in ANDROID_TVS)
#   ./build.sh --screensaver [IP …]  build, install, and make it the TV's screensaver
#   ./build.sh --screenshot IP       save a screenshot to build/screenshot.png
#   ./build.sh --find                list the Google TVs on this network
#
# Settings come from androidtv.env, outside the repo:
#   ${FAMILY_HUB_ANDROIDTV_ENV:-~/.config/family-hub/androidtv.env}
# The hub URL and service token are baked into the APK, so keep build/ private (it's gitignored).
# Needs a JDK (17+), the Android SDK's build-tools and a platform, and adb. See README.md.
set -euo pipefail
cd "$(dirname "$0")"

ENV_FILE="${FAMILY_HUB_ANDROIDTV_ENV:-$HOME/.config/family-hub/androidtv.env}"
# shellcheck disable=SC1090
[[ -f "$ENV_FILE" ]] && source "$ENV_FILE"
: "${HUB_URL:=}" "${HUB_VIEW:=family}" "${CF_ACCESS_CLIENT_ID:=}" "${CF_ACCESS_CLIENT_SECRET:=}"
: "${ANDROID_TVS:=}" "${ANDROID_KEYSTORE:=$(dirname "$ENV_FILE")/androidtv.keystore}"
: "${ANDROID_KEYSTORE_PASS:=family-hub}"
: "${ANDROID_SDK_ROOT:=${ANDROID_HOME:-$(ls -d /opt/homebrew/share/android-commandlinetools "$HOME/Library/Android/sdk" 2>/dev/null | head -1)}}"
PACKAGE=dev.homestream.tv
VERSION="$(node -p 'require("../../package.json").version' 2>/dev/null || echo 1.0.0)"
IFS=. read -r MAJ MIN PAT <<< "$VERSION"
VERSION_CODE=$((MAJ * 10000 + MIN * 100 + PAT))

json_string() { local s="${1//\\/\\\\}"; s="${s//\"/\\\"}"; printf '"%s"' "$s"; }

tools() {
  [[ -d "$ANDROID_SDK_ROOT" ]] || { echo "No Android SDK at '$ANDROID_SDK_ROOT'. Set ANDROID_SDK_ROOT; see README.md." >&2; exit 1; }
  BT="$(ls -d "$ANDROID_SDK_ROOT"/build-tools/* 2>/dev/null | sort -V | tail -1)"
  PLATFORM="$(ls -d "$ANDROID_SDK_ROOT"/platforms/android-* 2>/dev/null | sort -V | tail -1)"
  [[ -n "$BT" && -n "$PLATFORM" ]] || { echo "The SDK needs build-tools and a platform: sdkmanager \"platforms;android-34\" \"build-tools;34.0.0\"" >&2; exit 1; }
  ANDROID_JAR="$PLATFORM/android.jar"
  if [[ -z "${JAVA_HOME:-}" ]]; then JAVA_HOME="$(/usr/libexec/java_home -v 17+ 2>/dev/null || true)"; fi
  [[ -z "${JAVA_HOME:-}" && -d /opt/homebrew/opt/openjdk@17 ]] && JAVA_HOME=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home
  [[ -n "${JAVA_HOME:-}" ]] || { echo "No JDK 17 or later. Install one (brew install openjdk@17) or set JAVA_HOME." >&2; exit 1; }
  export JAVA_HOME PATH="$JAVA_HOME/bin:$PATH"
}

build() {
  tools
  rm -rf build/stage build/classes build/*.apk build/*.zip
  mkdir -p build/stage/assets build/classes build/res
  # The page is the Samsung TV app's, unchanged; only config.js differs.
  cp ../tizen/src/index.html ../tizen/src/app.js ../tizen/src/app.css build/stage/assets/
  {
    printf 'window.FAMILY_HUB = {\n'
    printf '  hubUrl: %s,\n' "$(json_string "$HUB_URL")"
    printf '  view: %s,\n' "$(json_string "$HUB_VIEW")"
    printf '  output: "android-tv",\n'
    printf '  envFile: "androidtv.env",\n'
    printf '  clientId: %s,\n' "$(json_string "$CF_ACCESS_CLIENT_ID")"
    printf '  clientSecret: %s\n' "$(json_string "$CF_ACCESS_CLIENT_SECRET")"
    printf '};\n'
  } > build/stage/assets/config.js
  [[ -z "$HUB_URL" ]] && echo "Warning: HUB_URL is empty in $ENV_FILE; the app will say no hub is set up." >&2

  # Icon and banner (320×180, what the Google TV home screen shows), from the Samsung icon.
  mkdir -p build/stage/res/drawable
  cp ../tizen/src/icon.png build/stage/res/drawable/icon.png
  sips -Z 150 ../tizen/src/icon.png --out build/banner-src.png >/dev/null
  sips --padToHeightWidth 180 320 --padColor 0B0D12 build/banner-src.png --out build/stage/res/drawable/banner.png >/dev/null 2>&1

  "$BT/aapt2" compile --dir build/stage/res -o build/res.zip
  "$BT/aapt2" link -o build/unsigned.apk -I "$ANDROID_JAR" --manifest AndroidManifest.xml \
    -A build/stage/assets build/res.zip --min-sdk-version 23 --target-sdk-version 34 \
    --version-code "$VERSION_CODE" --version-name "$VERSION"
  javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$ANDROID_JAR" \
    -d build/classes $(find src -name '*.java')
  "$BT/d8" --release --min-api 23 --lib "$ANDROID_JAR" --output build $(find build/classes -name '*.class')
  (cd build && zip -q unsigned.apk classes.dex)
  "$BT/zipalign" -f -p 4 build/unsigned.apk build/aligned.apk

  if [[ ! -f "$ANDROID_KEYSTORE" ]]; then
    # One key for every install: Android only upgrades an app signed by the same key.
    keytool -genkeypair -keystore "$ANDROID_KEYSTORE" -storepass "$ANDROID_KEYSTORE_PASS" -alias family-hub \
      -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Family Hub" >/dev/null 2>&1
    echo "Made a signing key at $ANDROID_KEYSTORE. Keep it: a new key means uninstalling the app first."
  fi
  "$BT/apksigner" sign --ks "$ANDROID_KEYSTORE" --ks-pass "pass:$ANDROID_KEYSTORE_PASS" \
    --out build/FamilyHub.apk build/aligned.apk
  rm -f build/unsigned.apk build/aligned.apk build/aligned.apk.idsig build/FamilyHub.apk.idsig build/classes.dex
  echo "Built build/FamilyHub.apk (Family Hub $VERSION)"
}

need_adb() { command -v adb >/dev/null || { echo "No adb. Install Android's platform tools (brew install --cask android-platform-tools)." >&2; exit 1; }; }

serial_for() {  # connect adb to a TV and print its serial ("IP:5555", or the device's own if it's on USB)
  local ip="$1" target="$1"
  [[ "$target" == *:* ]] || target="$ip:5555"
  adb connect "$target" >/dev/null 2>&1 || true
  if [[ "$(adb -s "$target" get-state 2>/dev/null)" == device ]]; then echo "$target"; return; fi
  return 1
}

install_on() {
  local ip="$1" serial
  if ! serial="$(serial_for "$ip")"; then
    echo "✗ $ip: couldn't connect. Is USB debugging on (Settings → System → Developer options), and did you allow this computer on the TV?" >&2
    return 1
  fi
  if ! adb -s "$serial" install -r build/FamilyHub.apk >/dev/null; then echo "✗ $ip: install failed" >&2; return 1; fi
  if [[ "$MODE" == screensaver ]]; then
    # Google TV's settings list only Google's screensavers, so choose this one directly.
    adb -s "$serial" shell settings put secure screensaver_components "$PACKAGE/.HubDream"
    adb -s "$serial" shell settings put secure screensaver_enabled 1
    echo "✓ $ip: installed; Family Hub is the screensaver"
  else
    adb -s "$serial" shell am start -n "$PACKAGE/.MainActivity" >/dev/null
    echo "✓ $ip: installed and started"
  fi
}

tvs_from() { TVS=("$@"); [[ ${#TVS[@]} -eq 0 ]] && read -r -a TVS <<< "$ANDROID_TVS"
  [[ ${#TVS[@]} -eq 0 ]] && { echo "Name the TVs: ./build.sh $OPT <IP> …, or set ANDROID_TVS in $ENV_FILE" >&2; exit 1; }; return 0; }

OPT="${1:-}"; MODE=app
case "$OPT" in
  --install|--screensaver)
    [[ "$OPT" == --screensaver ]] && MODE=screensaver
    shift; need_adb; tvs_from "$@"; build
    failed=0
    for ip in "${TVS[@]}"; do install_on "$ip" || failed=1; done
    exit $failed
    ;;
  --screenshot)
    need_adb; serial="$(serial_for "${2:?Usage: ./build.sh --screenshot <TV IP>}")" || { echo "Couldn't connect to $2" >&2; exit 1; }
    mkdir -p build && adb -s "$serial" exec-out screencap -p > build/screenshot.png && echo "Saved build/screenshot.png"
    ;;
  --find)
    echo "Google TVs on this network (Android TV remote service):"
    { dns-sd -B _androidtvremote2._tcp local. & sleep 4; kill $! 2>/dev/null; } | awk 'NR > 4 && $2 == "Add" { $1=$2=$3=$4=$5=$6=""; print "  " substr($0, 7) }'
    echo "Resolve one with: dns-sd -L \"<name>\" _androidtvremote2._tcp local."
    ;;
  "") build ;;
  *) echo "Unknown option $1. See the top of build.sh." >&2; exit 1 ;;
esac
