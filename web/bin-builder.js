'use strict';

// Custom .bin builder: pick a GP-5 firmware file, change preset
// names / volume / tempo and the boot animation, save a new file. Installing it is a
// separate step (Settings → GP-5 firmware), and nothing here touches the pedal.
(() => {
  const PALETTE = [[0, 0, 0], [255, 255, 255], [255, 107, 46], [115, 217, 255]];
  let image = null;
  let fileName = '';
  let changed = 0;

  const status = (text) => { $('bin-status').textContent = text; };

  function logoFrames(line1, line2) {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 34;
    const draw = canvas.getContext('2d', { willReadFrequently: true });
    return [52, 110, 144].map((bar) => {
      draw.fillStyle = '#000';
      draw.fillRect(0, 0, 160, 34);
      draw.fillStyle = '#ff6b2e';
      draw.fillRect(8, 28, bar, 3);
      draw.fillStyle = '#fff';
      draw.font = '800 13px monospace';
      draw.fillText(line1, 8, 15, 148);
      draw.fillStyle = '#73d9ff';
      draw.font = '600 9px monospace';
      draw.fillText(line2, 8, 25, 148);
      const rgba = draw.getImageData(0, 0, 160, 34).data;
      const pixels = new Uint8Array(160 * 34);
      for (let i = 0; i < pixels.length; i += 1) {
        const distance = ([r, g, b]) => (rgba[4 * i] - r) ** 2 + (rgba[4 * i + 1] - g) ** 2 + (rgba[4 * i + 2] - b) ** 2;
        pixels[i] = PALETTE.reduce((best, color, n) => (distance(color) < distance(PALETTE[best]) ? n : best), 0);
      }
      return pixels;
    });
  }

  function base64(bytes) {
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  }

  function field(value, type, label, max) {
    const input = document.createElement('input');
    input.className = 'field';
    input.type = type;
    input.value = value;
    input.setAttribute('aria-label', label);
    if (type === 'text') input.maxLength = max;
    return input;
  }

  function renderRows() {
    const { presets } = FrostStorageLib.parseFirmware(image);
    $('bin-list').replaceChildren(...presets.map((preset) => {
      const row = document.createElement('div');
      row.className = 'bin-row';
      const code = document.createElement('strong');
      code.textContent = patchCode(preset.slot - 1);
      const name = field(preset.name, 'text', `${code.textContent} 이름`, 10);
      const volume = field(preset.volume, 'number', `${code.textContent} 음량`);
      const bpm = field(preset.bpm, 'number', `${code.textContent} BPM`);
      const apply = () => {
        try {
          image = FrostStorageLib.setPreset(image, preset.slot, { name: name.value, volume: Number(volume.value), bpm: Number(bpm.value) });
          changed += 1;
          status(`${code.textContent} 반영 · 다 고친 뒤 “새 .bin 저장”을 누르세요`);
        } catch (err) { status(err.message); }
      };
      for (const input of [name, volume, bpm]) input.addEventListener('change', apply);
      row.append(code, name, volume, bpm);
      return row;
    }));
  }

  async function load(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      FrostStorageLib.parseFirmware(bytes);
      image = bytes;
      fileName = file.name;
      changed = 0;
      renderRows();
      $('bin-save').disabled = false;
      $('bin-logo').disabled = false;
      status(`${file.name} 열림 · 프리셋 이름 / 음량 / BPM을 고칠 수 있습니다`);
    } catch (err) {
      image = null;
      $('bin-list').replaceChildren();
      $('bin-save').disabled = true;
      $('bin-logo').disabled = true;
      status(err.message);
    }
  }

  function applyLogo() {
    try {
      const gif = FrostStorageLib.encodeGif(logoFrames($('bin-line1').value, $('bin-line2').value), PALETTE, [12, 14, 35]);
      image = FrostStorageLib.setBootGif(image, gif);
      changed += 1;
      $('bin-preview').src = URL.createObjectURL(new Blob([gif], { type: 'image/gif' }));
      $('bin-preview').hidden = false;
      status('부팅 로고를 넣었습니다.');
    } catch (err) { status(err.message); }
  }

  function save() {
    const name = `${fileName.replace(/\.bin$/i, '')}-custom.bin`;
    if (window.GP5Native?.saveBase64File) window.GP5Native.saveBase64File(name, base64(image));
    else {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([image]));
      link.download = name;
      link.click();
    }
    status(`${changed}곳을 고친 ${name} · 저장 위치를 고르세요. 설치는 설정 → GP-5 펌웨어에서 합니다.`);
  }

  $('btn-bin-builder').addEventListener('click', () => $('bin-modal').showModal());
  $('btn-close-bin').addEventListener('click', () => $('bin-modal').close());
  $('bin-open').addEventListener('click', () => $('bin-file').click());
  $('bin-file').addEventListener('change', () => {
    const file = $('bin-file').files[0];
    $('bin-file').value = '';
    if (file) load(file);
  });
  $('bin-logo').addEventListener('click', applyLogo);
  $('bin-save').addEventListener('click', save);
})();
