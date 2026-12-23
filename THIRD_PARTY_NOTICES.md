# Third-party notices

The MIT license in `LICENSE` covers the code written for PedalCue. The parts below come from other projects and keep their own licenses.

## Frost (`vendor/frost/`), MIT

The web editor from [freelender/frost-gp5](https://github.com/freelender/frost-gp5) at commit `565819faf140a086469c6b0bcbbe1c5d90ac0263`. Copyright (c) 2026 Frost contributors, copyright (c) 2026 the OpenGP5 contributors. The full text is in `vendor/frost/LICENSE`, and Frost's own sources are listed in `vendor/frost/THIRD_PARTY_NOTICES.md`. The USB flasher in `web/flasher/` follows OpenGP5 and has its license next to it.

PedalCue uses Frost for the preset storage format, the capture converter, the effect catalogue, the pedal and amp artwork, and the full editor screen.

Changed here:

| File | Change |
| --- | --- |
| `web/pedal.js` | Detects firmware that can list its presets in one reply |
| `web/store.js` | Reads preset names from that list and reuses files already scanned |
| `web/stored_units.js`, `web/effects.json` | Three more effect types, 68 to 70 |
| `web/color_icons.js` | Icons for those three |
| `web/converter/convert.js` | Reads input levels given in dBu, takes segment and batch sizes as options |

## Firmware (`firmware/`), MIT

`firmware/frost-gp5.patch` changes Frost at the same commit. The firmware file in releases is built from Frost and [OpenGP5](https://github.com/OpenGP5/OpenGP5), both MIT, with Frost's built-in cabinet, "Cookie Monster" from the Jesters Brutal Pack 1.0 (CC0 1.0). Frost's notices for these parts are in `vendor/frost/THIRD_PARTY_NOTICES.md`. The compilers are downloaded by the build script and are not part of this repository.

## OpenGP5, MIT

`android/java/app/pedalcue/Gp5Firmware.java` follows the image format and USB update messages of `gp5tool` from [OpenGP5](https://github.com/OpenGP5/OpenGP5). Copyright (c) 2026 the OpenGP5 contributors. The text is in `vendor/frost/web/flasher/LICENSE-OpenGP5`.

## gp5-wc, Apache-2.0

`web/gp5_sysex.json` and `web/gp5_cc.json` are cut down from the command tables in [helvecioneto/gp5-wc](https://github.com/helvecioneto/gp5-wc). `web/incoming.js` ports two of its parsers, for patch names and for status messages. Changes: commands this app never sends were removed, and the parsers were rewritten for its state object. License text: `LICENSES/Apache-2.0.txt`.

## Fonts on the project page (`site/fonts/`), SIL Open Font License 1.1

- Archivo. Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)
- Archivo Black. Copyright 2017 The Archivo Black Project Authors (https://github.com/Omnibus-Type/ArchivoBlack)
- Space Mono. Copyright 2016 The Space Mono Project Authors (https://github.com/googlefonts/spacemono)

License text: `LICENSES/OFL-1.1.txt`. The app itself uses the phone's own fonts.

## Trademarks

Valeton and GP-5 belong to their owner. PedalCue is an independent project with no connection to Valeton. This repository has no Valeton firmware in it. Song and artist names in the sample setlist only label presets.
