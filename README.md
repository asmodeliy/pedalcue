<h1 align="center"><img src="site/icon.svg" width="56" height="56" alt="" valign="middle">&nbsp; PedalCue</h1>

<p align="center">
  <a href="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml"><img src="https://github.com/asmodeliy/pedalcue/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Android-8%2B-3ddc84?logo=android&logoColor=white" alt="Android 8+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT"></a>
</p>

<p align="center">English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ko.md">한국어</a></p>

<h2 align="center">One tap per part of the song.</h2>

<p align="center">An Android app for playing live with a Valeton GP-5. Intro, riff and solo are presets on the pedal, and the phone switches between them over Bluetooth or USB.</p>

<h3 align="center"><a href="https://asmodeliy.github.io/pedalcue/">Try it in the browser</a> · <a href="https://github.com/asmodeliy/pedalcue/releases/latest">Download the APK</a> · <a href="docs/demo.mp4">Watch the video (27 s)</a></h3>

<p align="center"><a href="docs/demo.mp4"><img src="docs/demo.webp" width="880" alt="PedalCue demo: switching song parts, editing a tone, tuning"></a></p>

## Features

<table>
<tr>
<td width="50%" valign="top">

### Songs with parts

Tap a part and the pedal loads its preset. With the open firmware, the song and part name appear on the pedal, and the app marks a preset as loaded only after the pedal confirms it.

</td>
<td width="50%"><img src="docs/stage.webp" width="100%" alt="Tapping Riff and Solo on the stage screen"></td>
</tr>
<tr>
<td width="50%" valign="top">

### Turn the knob, hear it

Tone changes go to the pedal while you drag. Undo works, and nothing is saved until you say so.

</td>
<td width="50%"><img src="docs/tone.webp" width="100%" alt="Raising the gain of an overdrive in the tone editor"></td>
</tr>
<tr>
<td width="50%" valign="top">

### Amp captures, converted on the phone

Search TONE3000 or open a `.nam` file. The phone fits the pedal’s smaller amp model to the capture, measures the error and refuses to save a bad match. The fitting code is Frost’s. See [`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs).

</td>
<td width="50%"><img src="docs/captures.webp" width="100%" alt="Search for amp captures on TONE3000"></td>
</tr>
<tr>
<td width="50%" valign="top">

### The pedal’s own tuner

Turn it on from the phone and read the note from where you stand.

</td>
<td width="50%"><img src="docs/tuner.webp" width="100%" alt="Tuner needle settling on A2"></td>
</tr>
</table>

## Also in the app

- Focus mode with large controls, solo boost, tap tempo, bypass and backing volume.
- Rename, copy, swap, back up and restore presets, and load cabinet impulse responses.
- Practice player with speed control, A–B loop, metronome and preset changes at set times.
- English, Chinese and Korean. The looper, footswitch and full editor screens come from Frost and are in English.

### What works with which firmware

| | Stock Valeton firmware | Open firmware based on Frost |
| --- | --- | --- |
| Switch presets, tuner, solo boost, CTL | yes | yes |
| Turn single blocks on and off | yes | in the tone editor |
| Song and part names on the pedal screen | no | yes |
| Live tone editing, preset storage, captures | no | yes |

The open firmware is in [`firmware/`](firmware/README.md): a patch on Frost, a build script and install steps. Unmodified Frost works too, without song names on the pedal screen.

## The harder parts

**A pedal that decodes 20 bytes at a time.** Messages are MIDI SysEx with a CRC-8 checksum, each byte split into two. Over Bluetooth, every write has to fit the pedal's 20-byte decoder, so [`frost-midi.js`](web/frost-midi.js) cuts frames into packets the pedal can join again.

**Switching has to be trustworthy on stage.** With the open firmware, the app marks a preset as loaded only after the pedal confirms it. With stock firmware it shows the new preset as soon as the command is sent. If you tap again while a switch is pending, only the latest tap is kept ([`sysex.js`](web/sysex.js), [`commands.js`](web/commands.js)).

**Two firmwares, one app.** On connect the app asks a question only the open firmware can answer, then falls back to the stock protocol.

**Converting amp models on a phone.** A NAM capture is a neural network too large for the pedal. A worker in the WebView plays test signals through it, fits the pedal's smaller model to the result, and measures the error on audio it did not train on ([`nam-converter-worker.mjs`](bundles/nam-converter-worker.mjs)). The fitting code is Frost's.

**A build without Gradle.** [`build.sh`](build.sh) calls esbuild, aapt2, javac, d8 and apksigner directly. Tests and a signed APK take about 10 seconds on an M5 MacBook Air.

## Run it

Needs Node 22 or newer.

```bash
npm ci
```

```bash
npm run demo
```

This serves the project page and the browser demo at http://127.0.0.1:8055. The app talks to a simulated pedal and sends it the same messages it would send a real one.

To build the APK you also need JDK 21 and Android SDK 36 with build-tools 36.0.0. The result is `dist/PedalCue.apk`, for Android 8.0 or newer.

```bash
npm run build
```

The first build creates a signing key in `keystore/`, which git ignores. Keep it if you want to update an installed copy.

## Tests

`npm test` runs the protocol, storage and conversion code against a simulated pedal, and checks that every Korean string has an English and a Chinese translation. `npm run ui-check` opens every screen in headless Chrome in three languages and fails on overflow, cut-off text, low contrast and small touch targets. Two tests of the firmware file editor need a Valeton firmware file, which I can't share, so they are skipped by default.

## Layout

```
web/                   screens and pedal protocol, plain JavaScript
bundles/               entry points that wrap Frost modules for the app
android/java/          Bluetooth, USB MIDI, sign-in, downloads, updates
firmware/              patch and build script for the open firmware
vendor/frost/          Frost web editor (MIT)
tests/                 tests and the simulated pedal
site/                  project page in three languages
tools/                 asset build and demo server
```

The interface is written in Korean and [`i18n.js`](web/i18n.js) swaps it for English or Chinese as the page changes.

## What is new here and what is not

The stage, setlist, practice and tone screens, the Android side, the connection handling and the installer around the converter are new in this repository. The storage format, capture converter, effect list, pedal artwork and full editor come from [Frost](https://github.com/freelender/frost-gp5). The stock command tables come from [gp5-wc](https://github.com/helvecioneto/gp5-wc).

## Status

I use this with my own pedal. Automated tests run against the simulated pedal, and not every feature has been checked on real hardware. Try storage and firmware features with a backup at hand.

PedalCue is an independent project and has no connection to Valeton.

## License

The new code is [MIT](LICENSE). Other parts are MIT and Apache-2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
