#!/bin/sh
# Collects everything the WebView loads into one directory: web/, the bundled Frost modules and its artwork.
set -eu
cd "$(dirname "$0")/.."
ASSETS=$1
FROST=vendor/frost
mkdir -p "$ASSETS/firmware"

bundle() { # entry, output name, extra esbuild flags
  entry=$1 name=$2
  shift 2
  npx esbuild "$entry" --bundle --minify --log-level=warning --charset=utf8 --format=iife --external:./pt-BR.js?v=1.14.0 \
    --outfile="$ASSETS/$name" "$@"
}
# Frost modules read import.meta.url, which a classic script does not have.
meta() { echo "--define:import.meta.url=\"file:///android_asset/$1\""; }
# Android serves assets by exact name, so the web editor's cache queries have to go.
drop_query() { perl -pi -e 's/\?v=\$\{[A-Za-z0-9_\$]*\}//g' "$@"; }

cp -R web/. "$ASSETS/"
cp "$FROST/web/effects.json" "$FROST/presets/factory.json" "$ASSETS/"
bundle bundles/preset-library.mjs storage-lib.js "$(meta frost-tools.js)" --global-name=FrostStorageLib
bundle bundles/frost-tools.mjs frost-tools.js "$(meta frost-tools.js)"
bundle bundles/nam-install.mjs nam-storage.js --global-name=FrostNamStorage
bundle bundles/nam-converter-worker.mjs nam-converter-worker.js
bundle "$FROST/web/looper_worklet.js" looper-worklet.js

# The complete Frost editor as one more app screen: its page without web fonts, styled by
# editor-embed.css so firmware installs and the screens this app already has stay hidden.
bundle bundles/frost-editor.mjs frost-editor.js "$(meta frost-editor.js)"
bundle "$FROST/web/convert_worker.js" editor-convert-worker.js "$(meta editor-convert-worker.js)" \
  --banner:js="self.Worker=undefined;"
drop_query "$ASSETS/frost-editor.js" "$ASSETS/storage-lib.js"
cp "$FROST/web/firmware/manifest.json" "$ASSETS/firmware/"
cp "$FROST/web/frost_logo.png" "$FROST/web/frost_logo_clear.png" "$ASSETS/"
cp -R "$FROST/web/gear" "$ASSETS/gear"
for css in style rig color-shell color-kit color color-ui color-dark; do
  sed -E 's/\?v=[0-9.]+//g' "$FROST/web/$css.css" > "$ASSETS/$css.css"
done
sed -E -e '/fonts\.(googleapis|gstatic)/d' -e 's/\?v=[0-9.]+//g' \
  -e 's#<script type="module" src="app\.js"></script>#<script src="frost-editor.js"></script>#' \
  -e 's#</head>#<link rel="stylesheet" href="editor-embed.css"></head>#' \
  "$FROST/web/index.html" > "$ASSETS/frost-editor.html"
# The three skins' drawing colours, scoped to this app's tone chain.
awk '/^:root, \[data-skin="frost"\] \{|^\[data-skin="(vintage|noir)"\] \{/ && count < 3 { count++; on = 1; sub(/^:root, \[data-skin="frost"\]/, ".tone-chain"); sub(/^\[data-skin="vintage"\]/, "[data-skin=\"vintage\"] .tone-chain"); sub(/^\[data-skin="noir"\]/, "[data-skin=\"noir\"] .tone-chain") } on { print } on && /^\}/ { on = 0 }' \
  "$FROST/web/rig.css" > "$ASSETS/frost-skins.css"
