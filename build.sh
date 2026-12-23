#!/bin/sh
# Builds dist/PedalCue.apk without Gradle: esbuild (tools/assets.sh) -> aapt2 -> javac -> d8 -> zipalign -> apksigner.
set -eu
cd "$(dirname "$0")"

SDK="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
BT="$SDK/build-tools/36.0.0"
JAR="$SDK/platforms/android-36/android.jar"
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21}"
export PATH="$JAVA_HOME/bin:$PATH"
OUT="${PEDALCUE_RELEASE_DIR:-dist}"

for f in web/*.js; do node --check "$f"; done
node --test tests/*.test.mjs
[ -d node_modules ] || npm ci

mkdir -p build "$OUT" keystore
W=$(mktemp -d build/work.XXXXXXXX)
trap 'find "$W" -depth -delete' EXIT
ASSETS="$W/assets"
mkdir -p "$W/classes" "$W/dex"

tools/assets.sh "$ASSETS"

"$BT/aapt2" compile --dir android/res -o "$W/res.zip"
"$BT/aapt2" link -o "$W/base.apk" -I "$JAR" --manifest android/AndroidManifest.xml -A "$ASSETS" "$W/res.zip"
javac -Xlint:-options -encoding utf-8 --release 11 -classpath "$JAR" -d "$W/classes" android/java/app/pedalcue/*.java
"$BT/d8" --release --min-api 26 --lib "$JAR" --output "$W/dex" $(find "$W/classes" -name '*.class')
(cd "$W/dex" && zip -q ../base.apk classes.dex)
"$BT/zipalign" -f -p 4 "$W/base.apk" "$W/aligned.apk"

# First build makes a local signing key. It is git-ignored; keep it to update an installed copy.
if [ ! -f keystore/pedalcue.jks ]; then
  (umask 077; openssl rand -hex 24 > keystore/pass.txt)
  keytool -genkeypair -keystore keystore/pedalcue.jks -storepass:file keystore/pass.txt -keypass:file keystore/pass.txt \
    -alias pedalcue -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=PedalCue"
  chmod 600 keystore/pedalcue.jks
fi
"$BT/apksigner" sign --ks keystore/pedalcue.jks --ks-key-alias pedalcue --ks-pass file:keystore/pass.txt \
  --out "$OUT/PedalCue.apk" "$W/aligned.apk"
"$BT/apksigner" verify "$OUT/PedalCue.apk"

# The in-app updater checks a download against these four values.
"$BT/aapt2" dump badging "$OUT/PedalCue.apk" > "$W/badging.txt"
node - "$OUT" "$W/badging.txt" <<'JS'
const fs = require('node:fs');
const [out, badging] = process.argv.slice(2);
const apk = fs.readFileSync(`${out}/PedalCue.apk`);
const [, code, name] = fs.readFileSync(badging, 'utf8').match(/versionCode='(\d+)' versionName='([^']+)'/);
const sha256 = require('node:crypto').createHash('sha256').update(apk).digest('hex');
fs.writeFileSync(`${out}/PedalCue.release.json`,
  JSON.stringify({ versionCode: Number(code), versionName: name, size: apk.length, sha256 }) + '\n');
JS
ls -lh "$OUT/PedalCue.apk"
