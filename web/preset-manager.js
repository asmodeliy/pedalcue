'use strict';

// Preset storage on the pedal: real names, rename/copy/swap, backup/restore, cabinet IRs.
const FrostPresetManager = (() => {
  const NAMES_KEY = 'gp5_pedal_names_v1';
  let names = load();
  let busy = false;
  let importSlot = null;

  function load() {
    try {
      const saved = JSON.parse(localStorage.getItem(NAMES_KEY));
      return saved && typeof saved === 'object' ? saved : {};
    } catch { return {}; }
  }

  function persist() { try { localStorage.setItem(NAMES_KEY, JSON.stringify(names)); } catch {} }
  const name = (idx) => names[idx] || null;
  function renamed(idx, value) { names[idx] = value; persist(); }

  function setStatus(text) { $('manager-status').textContent = text; }

  async function open() {
    renderList();
    $('manager-modal').showModal();
    setStatus(Object.keys(names).length ? '마지막으로 읽은 이름입니다. 바뀌었으면 다시 읽으세요.' : '“페달에서 읽기”를 누르면 실제 프리셋 이름이 표시됩니다.');
  }

  async function withStore(label, task) {
    if (busy) return;
    if (state.protocol !== 'frost' || state.instrument !== 'guitar' || state.mode === 'none') {
      setStatus('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.');
      return;
    }
    busy = true;
    $('manager-modal').dataset.busy = 'true';
    window.GP5Native?.setNamInstallAwake?.(true);
    setStatus(label);
    try {
      const files = new FrostStorageLib.PedalFiles(frostStorageSession());
      const who = await files.who();
      if (!who || who.storage < 2) throw new Error('이 펌웨어는 저장소 접근을 지원하지 않습니다.');
      await task(new FrostStorageLib.Store(files, who.storage));
    } catch (err) {
      setStatus(`실패: ${err.message}`);
    } finally {
      busy = false;
      $('manager-modal').dataset.busy = 'false';
      window.GP5Native?.setNamInstallAwake?.(false);
    }
  }

  async function readNames(store) {
    const found = await store.presetNames();
    names = {};
    for (const [idx, preset] of Object.entries(found)) names[idx] = preset.name;
    persist();
    renderList();
    renderPatchGrid();
    renderDeck();
  }

  const read = () => withStore('페달에서 프리셋 이름을 읽는 중…', async (store) => {
    await readNames(store);
    setStatus(`프리셋 ${Object.keys(names).length}/60 · ${60 - Object.keys(names).length}칸 비어 있음`);
  });

  function askSlot(message, fallback) {
    const answer = window.prompt(message, String(fallback));
    if (answer === null) return null;
    const number = Number(answer);
    if (!Number.isInteger(number) || number < 1 || number > FrostStorageLib.PRESETS) {
      toast('1–60 사이 번호를 입력하세요.');
      return null;
    }
    return number - 1;
  }

  function rename(idx) {
    const answer = window.prompt(`${patchCode(idx)} 새 이름 (영문·숫자 16자)`, patchName(idx));
    if (!answer || !answer.trim()) return;
    const value = String.fromCharCode(...FrostMidi.label(answer, 16));
    if (!value) { toast('영문·숫자로 입력하세요.'); return; }
    withStore('이름을 바꾸는 중…', async (store) => {
      await store.presetRename(idx, value);
      await readNames(store);
      setStatus(`${patchCode(idx)} 이름을 바꿨습니다.`);
    });
  }

  function copy(idx) {
    const to = askSlot(`${patchCode(idx)} “${patchName(idx)}” 를 복사할 번호 (1–60)`, idx + 1);
    if (to === null || to === idx) return;
    if (!window.confirm(`${patchCode(to)} “${patchName(to)}” 를 덮어쓸까요?`)) return;
    withStore('복사하는 중…', async (store) => {
      const record = await store.presetGet(idx);
      if (!record) throw new Error('비어 있는 프리셋입니다.');
      await store.presetPut(to, record);
      await readNames(store);
      setStatus(`${patchCode(to)}에 복사했습니다.`);
    });
  }

  function swap(idx) {
    const to = askSlot(`${patchCode(idx)}와 자리를 바꿀 번호 (1–60)`, idx + 1);
    if (to === null || to === idx) return;
    withStore('자리를 바꾸는 중…', async (store) => {
      await store.presetSwap(idx, to);
      await readNames(store);
      setStatus(`${patchCode(idx)} ↔ ${patchCode(to)} 자리를 바꿨습니다.`);
    });
  }

  function saveFile(fileName, text) {
    if (window.GP5Native?.saveTextFile) { window.GP5Native.saveTextFile(fileName, text); return; }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(link.href);
  }

  const backup = () => withStore('전체 백업을 읽는 중… 앱을 닫지 마세요.', async (store) => {
    const text = await store.backup();
    saveFile(`gp5-backup-${new Date().toISOString().slice(0, 10)}.frostbackup`, text);
    setStatus('백업을 만들었습니다. 저장 위치를 고르세요.');
  });

  async function restore(file) {
    const text = await file.text();
    if (!window.confirm(`“${file.name}” 백업으로 페달의 프리셋·앰프 모델·IR을 모두 덮어쓸까요? 지금 상태는 먼저 백업해 두세요.`)) return;
    await withStore('복원하는 중… 전원과 연결을 유지하세요.', async (store) => {
      await store.restore(text, (step) => setStatus(`복원 중 · ${step}`));
      await readNames(store);
      setStatus('복원했습니다. 프리셋을 다시 골라 주세요.');
    });
  }

  async function importIr(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await withStore('IR을 변환해 저장하는 중…', async (store) => {
      const label = file.name.replace(/\.wav$/i, '');
      const { record } = FrostStorageLib.convertIr(bytes, label);
      const used = await store.irs();
      let slot = 0;
      while (slot < store.irSlots && used[slot]) slot += 1;
      if (slot >= store.irSlots) throw new Error('비어 있는 IR 자리가 없습니다.');
      await store.irPut(slot, record);
      setStatus(`IR ${slot + 1}에 저장했습니다. 톤 편집 → 캐비닛 블록의 CAB에서 고르세요.`);
    });
  }

  const exportPreset = (idx) => withStore('프리셋을 파일로 만드는 중…', async (store) => {
    const file = await store.presetFile(idx);
    saveFile(`P${String(idx + 1).padStart(2, '0')}-${file.name.replace(/[^\w-]+/g, '_')}.frostpreset`, JSON.stringify(file));
    setStatus('파일을 만들었습니다. 저장 위치를 고르세요.');
  });

  async function importPreset(file) {
    const parsed = FrostStorageLib.parsePresetFile(await file.text());
    const idx = importSlot;
    if (idx === null) return;
    if (!window.confirm(`${patchCode(idx)} “${patchName(idx)}” 를 “${parsed.name}” 파일로 덮어쓸까요?`)) return;
    await withStore('프리셋 파일을 넣는 중…', async (store) => {
      const models = FrostTone.placeAssets(parsed.models, (await store.amps()).models, 1, 63);
      const irs = Object.fromEntries(Object.entries(await store.irs()).map(([i, value]) => [Number(i) + 1, value]));
      const cabs = FrostTone.placeAssets(parsed.cabs, irs, 1, store.irSlots);
      await store.presetImport(idx, parsed, models, cabs);
      await readNames(store);
      setStatus(`${patchCode(idx)}에 넣었습니다.`);
    });
  }

  function clearPreset(idx) {
    if (!window.confirm(`${patchCode(idx)} “${patchName(idx)}” 저장본을 지울까요? 되돌리려면 백업이 필요합니다.`)) return;
    withStore('슬롯을 비우는 중…', async (store) => {
      await store.presetDelete(idx);
      await readNames(store);
      setStatus(`${patchCode(idx)}을 비웠습니다.`);
    });
  }

  const sendSetlist = () => {
    if (!window.confirm('앱의 곡 목록으로 페달에 저장된 셋리스트를 덮어쓸까요? 한글 이름은 페달에서 표시되지 않아 영문만 남습니다.')) return;
    withStore('셋리스트를 페달에 보내는 중…', async (store) => {
      const setlist = new FrostStorageLib.SetlistStore(store);
      await setlist.read();
      const data = FrostTone.pedalSetlist(state.songSetlist);
      await setlist.write(data);
      setStatus(`${data.songs.length}곡을 페달에 저장했습니다.`);
    });
  };

  const smallButton = (label, onClick) => {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = 'button small';
    node.textContent = label;
    node.addEventListener('click', onClick);
    return node;
  };

  const assetRow = (title, ...buttons) => {
    const row = document.createElement('div');
    row.className = 'library-row';
    const label = document.createElement('strong');
    label.textContent = title;
    const actions = document.createElement('div');
    actions.className = 'manager-actions';
    actions.append(...buttons);
    row.append(label, actions);
    return row;
  };

  // The same converter the TONE3000 screen uses, for a .nam file chosen on the phone.
  async function convertNam(bytes, label) {
    const source = window.GP5Native?.namWorkerSource?.() || await (await fetch('nam-converter-worker.js')).text();
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const worker = new Worker(url);
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('변환이 너무 오래 걸립니다.')), namPrecise() ? 2700000 : 360000);
        const end = (done, value) => { clearTimeout(timer); done(value); };
        worker.onmessage = ({ data }) => {
          if (data.stage === 'done') end(resolve, data.record);
          else if (data.stage === 'quality_rejected') end(reject, new Error('원본과 차이가 커서 저장하지 않았습니다.'));
          else if (data.stage === 'error') end(reject, new Error('이 파일은 GP-5 모델로 바꿀 수 없습니다 (NAM A2 캡처만 가능).'));
          else setStatus(`앰프 모델 변환 중${data.percent == null ? '' : ` · ${data.percent}%`}…`);
        };
        worker.onerror = () => end(reject, new Error('변환기를 실행하지 못했습니다.'));
        worker.postMessage({ bytes, name: label, precise: namPrecise() }, [bytes.buffer]);
      });
    } finally {
      worker.terminate();
      URL.revokeObjectURL(url);
    }
  }

  async function importModel(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!/\.(nam|fcm)$/i.test(file.name)) throw new Error('.nam 또는 .fcm 파일을 고르세요.');
    await withStore('앰프 모델을 준비하는 중… 앱을 닫지 마세요.', async (store) => {
      const label = String.fromCharCode(...FrostMidi.label(file.name.replace(/\.(nam|fcm)$/i, ''), 15)) || 'AMP';
      const record = /\.fcm$/i.test(file.name) ? bytes : await convertNam(bytes, label);
      FrostStorageLib.checkRecord(record);
      const { models } = await store.amps();
      let slot = 1;
      while (slot <= 63 && models[slot]) slot += 1;
      if (slot > 63) throw new Error('비어 있는 MODEL 자리가 없습니다.');
      await store.ampPut(slot, record);
      await showAssets(store);
      setStatus(`MODEL ${slot}에 저장했습니다. 톤 편집에서 NAM 블록의 MODEL로 고르세요.`);
    });
  }

  const exportModel = (index, asset) => withStore('모델을 읽는 중…', async (store) => {
    const record = await store.ampGet(index);
    if (!record) throw new Error('모델을 읽지 못했습니다.');
    const name = `model-${index}-${asset.label.replace(/[^\w-]+/g, '_')}.fcm`;
    if (window.GP5Native?.saveBase64File) window.GP5Native.saveBase64File(name, btoa(String.fromCharCode(...record)));
    else saveFile(name, record);
    setStatus('파일을 만들었습니다. 저장 위치를 고르세요.');
  });

  // Amp models (kind "amp") and cabinet IRs (kind "ir") stored on the pedal.
  async function showAssets(store) {
    const files = await store.scan();
    const { models } = await store.amps(undefined, files);
    const irs = await store.irs(files);
    const rows = [['amp', '앰프', models, 0], ['ir', 'CAB', irs, 1]].flatMap(([kind, title, list, base]) =>
      Object.entries(list).map(([key, asset]) => {
        const index = Number(key);
        const code = `${title} ${index + base}`;
        return assetRow(`${code} · ${asset.label}`,
          smallButton('이름', () => renameAsset(kind, index, code, asset)),
          smallButton('삭제', () => removeAsset(kind, index, code, asset)),
          ...(kind === 'amp' ? [smallButton('파일로', () => exportModel(index, asset))] : []));
      }));
    $('manager-list').replaceChildren(smallButton('◀ 프리셋 목록', renderList), ...rows);
    const used = Object.keys(models).filter(i => i > 0 && i <= 63).length;
    setStatus(`앰프 모델 ${used}/63 · 캐비닛 ${Object.keys(irs).length}/${store.irSlots}`);
  }

  const assets = () => withStore('앰프 모델과 캐비닛을 읽는 중…', showAssets);

  function renameAsset(kind, index, code, asset) {
    const answer = window.prompt(`${code} 새 이름 (영문·숫자)`, asset.label);
    if (!answer || !answer.trim()) return;
    withStore('이름을 바꾸는 중…', async (store) => {
      await store.renameAsset(kind, index, FrostStorageLib.assetName(answer), asset.crc);
      await showAssets(store);
    });
  }

  function removeAsset(kind, index, code, asset) {
    if (!window.confirm(`${code} “${asset.label}” 를 페달에서 지울까요? 이걸 쓰는 프리셋은 소리가 달라집니다.`)) return;
    withStore('지우는 중…', async (store) => {
      if (kind === 'amp') await store.ampRemove(index);
      else await store.irRemove(index);
      await showAssets(store);
    });
  }

  function renderList() {
    const rows = Array.from({ length: 60 }, (_, idx) => {
      const row = document.createElement('div');
      row.className = 'library-row';
      const title = document.createElement('strong');
      title.append(`${patchCode(idx)} `, patchName(idx)); // two pieces, so a default name can be translated
      const actions = document.createElement('div');
      actions.className = 'manager-actions';
      const more = [
        smallButton('파일로 저장', () => exportPreset(idx)),
        smallButton('파일 불러오기', () => { importSlot = idx; $('manager-preset-file').click(); }),
        smallButton('비우기', () => clearPreset(idx)),
      ];
      for (const node of more) node.hidden = true;
      actions.append(
        smallButton('이름', () => rename(idx)),
        smallButton('복사', () => copy(idx)),
        smallButton('교환', () => swap(idx)),
        smallButton('⋯', () => { for (const node of more) node.hidden = !node.hidden; }),
        ...more,
      );
      row.append(title, actions);
      return row;
    });
    $('manager-list').replaceChildren(...rows);
  }

  function wire() {
    $('btn-preset-manager').addEventListener('click', open);
    $('btn-close-manager').addEventListener('click', () => { if (!busy) $('manager-modal').close(); });
    $('manager-modal').addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
    $('manager-read').addEventListener('click', read);
    $('manager-backup').addEventListener('click', backup);
    $('manager-setlist').addEventListener('click', sendSetlist);
    $('manager-assets').addEventListener('click', assets);
    $('manager-model').addEventListener('click', () => $('manager-model-file').click());
    $('manager-model-file').addEventListener('change', () => {
      const file = $('manager-model-file').files[0];
      $('manager-model-file').value = '';
      if (file) importModel(file).catch((err) => setStatus(`실패: ${err.message}`));
    });
    $('manager-preset-file').addEventListener('change', () => {
      const file = $('manager-preset-file').files[0];
      $('manager-preset-file').value = '';
      if (file) importPreset(file).catch((err) => setStatus(`실패: ${err.message}`));
    });
    for (const [button, input, handler] of [['manager-restore', 'manager-restore-file', restore], ['manager-ir', 'manager-ir-file', importIr]]) {
      $(button).addEventListener('click', () => $(input).click());
      $(input).addEventListener('change', () => {
        const file = $(input).files[0];
        $(input).value = '';
        if (file) handler(file).catch((err) => setStatus(`실패: ${err.message}`));
      });
    }
  }

  return { name, renamed, wire, writing: () => busy };
})();

window.frostPresets = FrostPresetManager;
FrostPresetManager.wire();
