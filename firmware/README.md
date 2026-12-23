# GP-5 firmware for PedalCue

[English](README.md) | [简体中文](README.zh-CN.md) | [한국어](README.ko.md)

[`frost-gp5.patch`](frost-gp5.patch) turns [Frost](https://github.com/freelender/frost-gp5/tree/565819f), an open firmware for the Valeton GP-5, into the build PedalCue works best with. Both are MIT licensed. There is no Valeton code in it.

> [!WARNING]
> Installing this replaces the pedal's firmware. Back up your presets first and don't cut the power while it installs. You do this at your own risk.

## What the patch adds

- Song and part names on the pedal screen, sent by the app
- A short status message, so the app sees volume, tuner and preset changes sooner
- Preset names in a few messages, without reading the whole storage
- Three overdrives: NATURL, CLEAR and ZEN
- A test signal for sound checks
- 54 starting presets, written only when the preset storage is empty
- The preset screen as the start screen, and a shorter boot

## Install

1. Back up your presets. For stock presets use Valeton's own editor.
2. Download `PedalCue-GP5-firmware.bin` from the [latest release](https://github.com/asmodeliy/pedalcue/releases/latest).
3. Connect the pedal by USB. Open Settings → GP-5 firmware in PedalCue, or open [Frost Studio](https://freelender.github.io/frost-gp5/) in desktop Chrome or Edge, and pick the file.
4. Wait about 90 seconds until the pedal restarts. It shows up in Bluetooth lists as `ron-p5 GP-5`, the firmware's older name.

If an install is interrupted, unplug the pedal, hold the footswitch and the PARA knob while plugging it back in, and install again. To go back to stock, install the official GP-5 firmware from Valeton the same way. Frost's [installation guide](https://github.com/freelender/frost-gp5/blob/565819f/docs/Installation%20Guide.MD) covers more cases.

## Build

On Linux x86_64 with git, Python 3, curl and `libc6-i386`:

```bash
firmware/build.sh
```

The script fetches Frost, OpenGP5, both compilers and the CC0 cabinet at fixed versions, applies the patch and writes `build/firmware/out/`. The [firmware workflow](../.github/workflows/firmware.yml) runs the same script and, with `--test`, Frost’s host tests, and its output is the file attached to releases.

## Status

The released file is built and tested by CI but **has not been installed on a real pedal yet**. My own pedal runs the same patch with one addition, music playback over Bluetooth. That part links a library from the chip maker that I have no right to share, so it is left out here. This build does MIDI over Bluetooth and audio over USB.
