'use strict';

// PedalCue stage tools, tone editor and tone library. Loaded after app.js and shares its globals.
const FrostUi = (() => {
  let catalog = null;
  let firmware = '';   // asked when the picker is needed; empty = older, hide newer effects
  let tones = null;
  let queue = Promise.resolve();
  let editor = null;
  const view = { chain: null, slot: null, values: [], picker: false, dirty: false, busy: false };
  const tools = { solo: null, bypass: false, tapAt: 0 };
  const pending = new Map();
  let models = null;
  let compare = null;
  const NAM = 33;
  const edits = FrostTone.history();

  const connected = () => state.protocol === 'frost' && state.instrument === 'guitar' && state.mode !== 'none';

  // The pedal answers one request at a time: every exchange goes through this queue.
  function ask(payload) {
    const session = connectionSession;
    const patch = state.currentPatch;
    const run = queue.then(() => {
      if (session !== connectionSession || patch !== state.currentPatch) {
        throw new Error('페달에서 읽은 값이 바뀌었습니다. 톤 편집을 다시 여세요.');
      }
      return frostStorageSession()(payload);
    });
    queue = run.catch(() => {});
    return run;
  }

  async function ready() {
    if (!catalog) catalog = await loadAssetJson('effects.json');
    if (!editor) editor = FrostTone.editor(ask, catalog);
    if (!connected()) throw new Error('오픈 펌웨어를 실행 중인 GP-5를 연결하세요.');
    if (state.recallStatus === 'loading') throw new Error('프리셋 적용이 끝난 뒤 다시 시도하세요.');
    return editor;
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const button = (label, onClick, className = 'button small') => {
    const node = el('button', className, label);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  };

  const effectName = (type) => (type === FrostTone.EMPTY ? '비어 있음' : catalog.effects[type]?.name || `#${type}`);

  function refresh() {
    const stock = state.protocol === 'stock';
    const frost = connected();
    const available = frost && !state.linkDelayed;
    // Controls keep their place while disconnected; they are only disabled.
    $('btn-looper').disabled = !(stock || available);
    for (const button of document.querySelectorAll('.stage-menu [data-open-pedal]')) button.disabled = !available;
    $('patch-vol-slider').disabled = !(stock || available);
    $('btn-ctl').disabled = !(stock || available);
    $('btn-solo').disabled = !(stock || available);
    for (const id of ['btn-bypass', 'btn-tap', 'btn-tone-edit', 'btn-tone-library', 'btn-preset-manager']) $(id).disabled = !available;
    $('patch-vol-name').textContent = frost ? '마스터 볼륨' : '프리셋 볼륨';
    if (frost && !refresh.wasFrost) {
      $('patch-vol-val').textContent = '–';
    }
    if (frost && state.confirmedPatch === null) $('patch-vol-slider').disabled = true;
    refresh.wasFrost = frost;
    if (!frost) {
      models = compare = null;
      if (refresh.hadSession) {
        edits.clear();
        view.dirty = false;
        if ($('tone-modal').open) $('tone-modal').close();
      }
      tools.solo = null;
      tools.bypass = false;
      paintToggle('btn-solo', false);
      paintToggle('btn-bypass', false);
    }
    refresh.hadSession = frost;
  }

  function paintToggle(id, on) {
    $(id).classList.toggle('active', on);
    if ($(id).getAttribute('aria-pressed') !== String(on)) $(id).setAttribute('aria-pressed', String(on));
  }

  function presetChanged() {
    models = compare = null;
    tools.solo = null;
    paintToggle('btn-solo', false);
    window.frostSound?.sync();
    view.dirty = false;
    edits.clear();
    paintHistory();
    if ($('tone-modal').open) loadChain().catch(fail);
  }

  const volume = (percent) => sendMidiCC(7, Math.round(percent * 127 / 100));

  // Master volume and bypass as the pedal reports them in its preset status.
  function status(bypassed, level) {
    const slider = $('patch-vol-slider');
    if (slider.disabled) slider.disabled = false;
    // A status reply can lag the finger by several BLE packets.
    if (!slider.matches(':active')) {
      state.patchVolume = Math.min(100, Math.round(level * 100 / 127));
      const value = String(state.patchVolume);
      if (slider.value !== value) slider.value = value;
      if ($('patch-vol-val').textContent !== value) $('patch-vol-val').textContent = value;
    }
    tools.bypass = Boolean(bypassed);
    paintToggle('btn-bypass', tools.bypass);
  }

  function ctl() {
    const packets = FrostTone.ctlMessages().map(bytes => bytesToHex(state.mode === 'ble' ? [0x80, 0x80, ...bytes] : bytes));
    const sent = state.mode === 'ble' && window.GP5Native?.sendBleBatch
      ? window.GP5Native.sendBleBatch(packets.join(' ')) : packets.every(packet => sendRawPacket(packet));
    if (!sent) { toast('GP-5가 앞선 요청을 처리 중입니다.'); return; }
    toast('CTL 전송 · 이 프리셋에 CTL로 지정한 블록이 전환됩니다');
  }

  async function solo() {
    if (tools.busy) return;
    tools.busy = true;
    try {
      if (window.frostSound && await window.frostSound.toggle()) return;
      const live = await ready();
      if (tools.solo) {
        await live.soloOff(tools.solo);
        tools.solo = null;
        toast('솔로 부스트 해제');
      } else {
        tools.solo = await live.soloOn();
        toast('솔로 부스트 켜짐');
      }
      paintToggle('btn-solo', Boolean(tools.solo));
    } catch (err) {
      toast(err.message);
    } finally {
      tools.busy = false;
    }
  }

  function bypass() {
    if (!sendMidiCC(90, tools.bypass ? 0 : 127)) return;
    tools.bypass = !tools.bypass;
    paintToggle('btn-bypass', tools.bypass);
    toast(tools.bypass ? '전체 바이패스 (원음)' : '바이패스 해제');
  }

  function tap() {
    if (!sendMidiCC(85, 127)) return;
    const now = performance.now();
    const gap = now - tools.tapAt;
    tools.tapAt = now;
    $('btn-tap').textContent = gap >= 200 && gap <= 2000 ? `탭 ${Math.round(60000 / gap)}` : '탭 템포';
  }

  function setStatus(text) { $('tone-status').textContent = text; }
  function fail(err) { setStatus(err.message); toast(err.message); }

  async function guarded(task, working = '적용 중…') {
    if (view.busy) return;
    view.busy = true;
    $('tone-modal').dataset.busy = 'true';
    setStatus(working);
    try {
      await task(await ready());
    } catch (err) {
      fail(err);
    } finally {
      view.busy = false;
      $('tone-modal').dataset.busy = 'false';
    }
  }

  async function readSelected(live) {
    const type = view.slot === null ? FrostTone.EMPTY : view.chain.types[view.slot];
    view.values = type === FrostTone.EMPTY ? [] : (await live.slot(view.slot)).values;
    view.cab = type === FrostTone.CABINET ? await live.cab(view.slot) : null;
  }

  async function loadChain() {
    await guarded(async (live) => {
      view.chain = await live.chain();
      firmware = FrostTone.firmwareVersion(await ask([0x7e, 0x1e]));
      const used = FrostTone.blocks(view.chain).filter((b) => b.type !== FrostTone.EMPTY);
      if (view.slot === null || view.chain.types[view.slot] === FrostTone.EMPTY) view.slot = used[0]?.slot ?? null;
      view.picker = false;
      await readSelected(live);
      renderEditor();
      setStatus(view.dirty ? '저장 안 한 변경이 있습니다' : '');
    }, '페달에서 읽는 중…');
  }

  function edited(message = '저장 안 한 변경이 있습니다') {
    view.dirty = true;
    setStatus(message);
    paintHistory();
  }

  function paintHistory() {
    const { undo, redo } = edits.size();
    $('tone-undo').disabled = !undo;
    $('tone-redo').disabled = !redo;
  }

  const travel = (direction) => guarded(async (live) => {
    if (pending.size) { setStatus('값을 보내는 중입니다. 잠시 뒤 다시 누르세요.'); return; }
    const entry = await edits[direction](live);
    if (!entry) { setStatus(''); return; }
    view.chain = await live.settled();
    view.picker = false;
    if (Number.isInteger(entry.slot)) view.slot = entry.slot;
    if (view.slot === null || view.chain.types[view.slot] === FrostTone.EMPTY) {
      view.slot = FrostTone.blocks(view.chain).find((b) => b.type !== FrostTone.EMPTY)?.slot ?? null;
    }
    await readSelected(live);
    renderEditor();
    edited(direction === 'undo' ? '실행 취소했습니다' : '다시 실행했습니다');
  });

  // What a block holds right now, so that replacing or deleting it can be undone.
  const blockState = (slotIndex) => {
    const type = view.chain.types[slotIndex];
    return type === FrostTone.EMPTY ? { type, enabled: false, values: [] }
      : { type, enabled: view.chain.enabled[slotIndex], values: [...view.values], cab: view.cab?.number || 0 };
  };

  function renderEditor() {
    const used = FrostTone.blocks(view.chain).filter((b) => b.type !== FrostTone.EMPTY);
    const chips = used.map((block) => {
      const chip = button(effectName(block.type), () => guarded(async (live) => {
        view.slot = block.slot;
        view.picker = false;
        await readSelected(live);
        renderEditor();
        setStatus('');
      }, '읽는 중…'), 'tone-chip');
      chip.setAttribute('aria-pressed', String(block.slot === view.slot));
      chip.classList.toggle('off', !block.enabled);
      const eff = catalog.effects[block.type];
      if (eff && window.FrostStorageLib?.gearSvg) {
        // The Frost editor's own drawing of the pedal, amp head or cabinet, in the chosen skin.
        const art = el('span', 'tone-gear');
        art.setAttribute('aria-hidden', 'true');
        art.innerHTML = FrostStorageLib.gearSvg(block.type, eff, catalog.colors[eff.category], block.enabled);
        chip.prepend(art);
      }
      return chip;
    });
    const free = view.chain.types.findIndex((type) => type === FrostTone.EMPTY);
    if (free >= 0) {
      chips.push(button('+ 블록', () => { view.slot = free; view.values = []; view.picker = true; renderEditor(); }, 'tone-chip add'));
    }
    $('tone-chain').replaceChildren(...chips);
    renderBlock();
  }

  function renderBlock() {
    const host = $('tone-block');
    if (view.slot === null) { host.replaceChildren(el('p', 'muted-xs', '블록을 추가하세요.')); return; }
    const type = view.chain.types[view.slot];
    const nodes = [];
    if (type !== FrostTone.EMPTY) {
      const on = view.chain.enabled[view.slot];
      const bar = el('div', 'tone-actions');
      const power = button(on ? '켜짐' : '꺼짐', () => guarded(async (live) => {
        await live.setEnabled(view.slot, !on);
        edits.push({ kind: 'enabled', slot: view.slot, from: on, to: !on });
        view.chain.enabled[view.slot] = !on;
        renderEditor();
        edited();
      }));
      power.classList.toggle('active', on);
      const move = (direction) => guarded(async (live) => {
        const order = FrostTone.movedOrder(view.chain, view.slot, direction);
        if (!order) { setStatus(''); return; }
        const previous = FrostTone.blocks(view.chain).map((block) => block.slot);
        view.chain = await live.setOrder(order);
        edits.push({ kind: 'order', from: previous, to: order });
        renderEditor();
        edited();
      });
      bar.append(power, button('◀', () => move(-1)), button('▶', () => move(1)),
        button('교체', () => { view.picker = !view.picker; renderBlock(); }),
        button('삭제', () => guarded(async (live) => {
          const removed = view.slot;
          const previous = blockState(removed);
          view.chain = await live.setType(removed, FrostTone.EMPTY);
          edits.push({ kind: 'type', slot: removed, from: previous, to: { type: FrostTone.EMPTY, enabled: false, values: [] } });
          view.slot = null;
          view.slot = FrostTone.blocks(view.chain).find((b) => b.type !== FrostTone.EMPTY)?.slot ?? null;
          await readSelected(live);
          renderEditor();
          edited();
        })));
      nodes.push(el('h3', 'tone-name', effectName(type)), bar);
    }
    if (view.picker || type === FrostTone.EMPTY) nodes.push(renderPicker());
    if (type !== FrostTone.EMPTY && !view.picker) {
      if (type === FrostTone.CABINET && view.cab) nodes.push(renderCab());
      if (type === NAM) nodes.push(renderModel(), renderNamEq());
      catalog.effects[type].params.slice(0, view.values.length).forEach((param, index) => {
        if (type !== NAM || index !== 0) nodes.push(renderParam(param, index));
      });
    }
    host.replaceChildren(...nodes);
  }

  function renderPicker() {
    const host = el('div', 'tone-picker');
    catalog.picker.forEach((types, category) => {
      host.append(el('h4', '', catalog.categories[category]));
      const row = el('div', 'tone-picker-row');
      for (const type of types) {
        if (type === FrostTone.EMPTY || !catalog.effects[type] || !FrostTone.supports(type, firmware)) continue;
        if (type === NAM && view.chain.types.some((t, i) => t === NAM && i !== view.slot)) continue;
        row.append(button(catalog.effects[type].name, () => guarded(async (live) => {
          const previous = blockState(view.slot);
          view.chain = await live.setType(view.slot, type);
          await live.setEnabled(view.slot, true);
          view.chain.enabled[view.slot] = true;
          view.picker = false;
          await readSelected(live);
          edits.push({ kind: 'type', slot: view.slot, from: previous, to: blockState(view.slot) });
          renderEditor();
          edited();
        }), 'tone-chip'));
      }
      host.append(row);
    });
    return host;
  }

  function renderNamEq() {
    const row = el('div', 'tone-eq');
    const slot = view.slot;
    const model = view.values[0];
    const current = view.values.slice(3, 6);
    if (current.length !== 3) return row;
    const choices = [
      ['플랫', [0, 0, 0]], ['선명하게', [-20, -5, 0]],
      ['부드럽게', [0, -5, -25]], ['보컬 반주', [-10, -25, -10]],
      ['저음 정리 −1 dB', FrostTone.trimNamBand(current, 0, catalog), true],
      ['고음 완화 −1 dB', FrostTone.trimNamBand(current, 2, catalog), true],
    ];
    for (const [label, values, trim] of choices) {
      const active = values.every((value, i) => value === current[i]);
      const choice = button(label, () => guarded(async live => {
        if (pending.size) { setStatus('값을 보내는 중입니다. 잠시 뒤 다시 누르세요.'); return; }
        if (active) { setStatus(view.dirty ? '저장 안 한 변경이 있습니다' : ''); return; }
        try {
          const entry = await live.namEq(slot, values, current, model);
          edits.push(entry);
          view.values.splice(3, 3, ...values);
          renderBlock();
          edited();
        } catch (error) {
          if (connected() && $('tone-modal').open) {
            await readSelected(live);
            renderBlock();
            edited();
          }
          throw error;
        }
      }));
      if (trim) {
        choice.classList.add('tone-trim');
        choice.disabled = active;
      } else choice.setAttribute('aria-pressed', String(active));
      row.append(choice);
    }
    return row;
  }

  function renderModel() {
    const slot = view.slot;
    const number = view.values[0];
    const session = connectionSession;
    const patch = state.currentPatch;
    const current = () => session === connectionSession && patch === state.currentPatch &&
      view.slot === slot && view.chain.types[slot] === NAM;
    const host = el('div');
    const row = el('label', 'tone-param');
    const select = el('select', 'field');
    for (let n = 0; n <= 63; n++) {
      if (models && n !== number && n && !models[n]) continue;
      const name = models?.[n]?.label || (n === 0 ? 'DEFAULT' : '');
      select.add(new Option(`MODEL ${n}${name ? ' · ' + name : ''}`, n));
    }
    select.value = String(number);
    row.append(el('span', '', 'NAM'), select);
    const bar = el('div', 'tone-actions');
    const change = target => {
      select.value = String(number);
      if (!current() || number === target) return;
      guarded(async live => {
        if (pending.size) { setStatus('값을 보내는 중입니다. 잠시 뒤 다시 누르세요.'); return; }
        const actual = await live.slot(slot);
        if (!current() || actual.type !== NAM || actual.values[0] !== number) {
          throw new Error('페달에서 읽은 값이 바뀌었습니다. 톤 편집을 다시 여세요.');
        }
        await live.setParam(slot, 0, target);
        if (!current()) return;
        edits.push({ kind: 'param', slot, index: 0, from: number, to: target });
        compare = { slot, number };
        view.values[0] = target;
        renderBlock();
        edited(`MODEL ${target} · 저장하려면 프리셋에 저장하세요.`);
      });
    };
    select.addEventListener('change', () => change(Number(select.value)));
    if (compare?.slot === slot && compare.number !== number) {
      const previous = compare.number;
      bar.append(button(`A/B · MODEL ${previous}`, () => change(previous)));
    }
    bar.append(button('모델 이름 읽기', () => guarded(async () => {
      const files = new FrostStorageLib.PedalFiles(frostStorageSession());
      const who = await files.who();
      if (!who || who.storage < 2) throw new Error('이 펌웨어는 저장소 접근을 지원하지 않습니다.');
      const result = await new FrostStorageLib.Store(files, who.storage).amps();
      if (!current()) return;
      models = result.models;
      renderBlock();
      setStatus(view.dirty ? '저장 안 한 변경이 있습니다' : '');
    }, '페달에서 읽는 중…')));
    host.append(row, bar, el('p', 'muted-xs', 'NAM은 한 번에 하나만 연주됩니다. 모델을 바꾸면 A/B로 이전 모델과 비교할 수 있습니다.'));
    return host;
  }

  function renderCab() {
    const row = el('label', 'tone-param');
    const select = el('select', 'field');
    for (let number = 0; number <= (view.chain.count > 6 ? 42 : 63); number += 1) {
      const name = number === view.cab.number ? view.cab.name : '';
      select.add(new Option(number === 0 ? '내장 캐비닛' : `IR ${number}${name ? ` · ${name}` : ''}`, number));
    }
    select.value = String(view.cab.number);
    select.addEventListener('change', () => guarded(async (live) => {
      await live.setCab(view.slot, Number(select.value));
      edits.push({ kind: 'cab', slot: view.slot, from: view.cab.number, to: Number(select.value) });
      view.cab = { number: Number(select.value), name: '' };
      edited();
    }));
    row.append(el('span', '', 'CAB'), select);
    return row;
  }

  // Slider drags send only the newest value, at most one in flight per control.
  function sendParam(slotIndex, index, raw) {
    const key = `${slotIndex}:${index}`;
    const running = pending.has(key);
    pending.set(key, raw);
    if (running) return;
    (async () => {
      try {
        const live = await ready();
        let sent;
        do {
          sent = pending.get(key);
          await live.setParam(slotIndex, index, sent);
        } while (pending.get(key) !== sent);
        edited();
      } catch (err) {
        fail(err);
      } finally {
        pending.delete(key);
      }
    })();
  }

  function renderParam(param, index) {
    const row = el('label', 'tone-param');
    const slotIndex = view.slot;
    const raw = view.values[index];
    row.append(el('span', '', param.name));
    const apply = (value) => {
      edits.push({ kind: 'param', slot: slotIndex, index, from: view.values[index], to: value });
      view.values[index] = value;
      if (view.chain.types[slotIndex] === NAM && index >= 3 && index <= 5) {
        $('tone-block').querySelector('.tone-eq')?.replaceWith(renderNamEq());
      }
      sendParam(slotIndex, index, value);
    };
    if (param.labels) {
      const select = el('select', 'field');
      param.labels.forEach((label, i) => select.add(new Option(label, param.min + i)));
      select.value = String(raw);
      select.addEventListener('change', () => apply(Number(select.value)));
      row.append(select);
      return row;
    }
    const slider = el('input');
    slider.type = 'range';
    slider.min = String(param.min);
    slider.max = String(param.max);
    slider.step = String(param.step || 1);
    slider.value = String(raw);
    const output = el('output', '', FrostTone.formatValue(param, raw));
    slider.addEventListener('input', () => {
      const value = Number(slider.value);
      output.textContent = FrostTone.formatValue(param, value);
      apply(value);
    });
    row.append(slider, output);
    return row;
  }

  function fillSaveForm(name, preset) {
    const select = $('tone-save-slot');
    select.replaceChildren(...Array.from({ length: FrostTone.PRESETS }, (_, i) => new Option(`${patchCode(i)} ${patchName(i)}`, i)));
    select.value = String(preset);
    $('tone-save-name').value = name.slice(0, 16);
  }

  async function previewCapture(exchange, installed, progress) {
    await ready();
    const live = FrostTone.editor(exchange, catalog);
    const tone = FrostNamStorage.previewTone(installed.preview, catalog);
    presetChanged();
    view.dirty = true;
    await live.applyTone(tone, (i, total, name) => progress(`${tone.name} · ${i}/${total} ${name}`));
    await live.settled();
  }

  async function openPreview(name, model, lowVolume) {
    await open();
    fillSaveForm(name, state.currentPatch);
    if (view.chain) edited(lowVolume ? '마스터 볼륨이 낮습니다.' : `MODEL ${model} · 저장하려면 프리셋에 저장하세요.`);
  }

  async function open() {
    models = compare = null;
    view.slot = null;
    view.chain = null;
    $('tone-chain').replaceChildren();
    $('tone-block').replaceChildren();
    fillSaveForm(patchName(state.currentPatch), state.currentPatch);
    paintHistory();
    $('tone-modal').showModal();
    await loadChain();
  }

  async function save() {
    const preset = Number($('tone-save-slot').value);
    const label = FrostMidi.label($('tone-save-name').value, 16);
    if (!label.length) { toast('프리셋 이름을 영문·숫자로 입력하세요.'); return; }
    if (!window.confirm(`지금 소리를 ${patchCode(preset)} “${patchName(preset)}” 자리에 덮어써 저장할까요?`)) return;
    await guarded(async (live) => {
      await live.save(preset, label);
      view.dirty = false;
      clearGainOverride(preset);
      FrostPresetManager.renamed(preset, String.fromCharCode(...label));
      state.currentPatch = preset;
      state.confirmedPatch = preset;
      window.frostStage?.clearLabel();
      renderDeck();
      renderPatchGrid();
      fillSaveForm(String.fromCharCode(...label), preset);
      setStatus(`${patchCode(preset)}에 저장했습니다`);
    }, '페달에 저장 중…');
  }

  function revert() {
    $('tone-modal').close();
    view.dirty = false;
    selectPatch(state.currentPatch);
    toast('저장된 프리셋을 다시 불러옵니다');
  }

  async function openLibrary() {
    if (!catalog) catalog = await loadAssetJson('effects.json');
    if (!tones) {
      const upgraded = await loadAssetJson('tone-recipes.json');
      const factory = await loadAssetJson('factory.json');
      tones = [
        { title: '합주곡 업그레이드', list: upgraded.tones },
        { title: 'Frost 기본 톤', list: factory.presets.map((p) => ({ name: p.name, description: p.description, chain: p.chain })) },
      ];
    }
    $('library-list').replaceChildren(...tones.flatMap((group) => [
      el('h3', 'tone-name', group.title),
      ...group.list.map((tone) => {
        const row = el('div', 'library-row');
        const copy = el('div');
        copy.append(el('strong', '', tone.name), el('small', 'muted-xs', tone.description || ''));
        row.append(copy, button('적용', () => applyTone(tone)));
        return row;
      }),
    ]));
    $('library-status').textContent = '적용하면 바로 소리만 바뀌고, 저장하기 전까지 페달의 프리셋은 그대로입니다.';
    $('library-modal').showModal();
  }

  async function applyTone(tone) {
    if (view.busy) return;
    view.busy = true;
    $('library-modal').dataset.busy = 'true';
    try {
      const live = await ready();
      edits.clear();
      await live.applyTone(tone, (i, total, name) => { $('library-status').textContent = `${tone.name} · ${i}/${total} ${name}`; });
      $('library-modal').close();
      view.busy = false;
      await open();
      const target = Number.isInteger(tone.slot) ? tone.slot - 1 : state.currentPatch;
      fillSaveForm(tone.name, target);
      view.dirty = true;
      setStatus(`“${tone.name}” 적용됨 · 들어보고 마음에 들면 저장하세요`);
    } catch (err) {
      $('library-status').textContent = `${err.message} (현재 소리는 일부만 바뀌었을 수 있어요. 프리셋을 다시 고르면 원래대로 돌아갑니다.)`;
    } finally {
      view.busy = false;
      $('library-modal').dataset.busy = 'false';
    }
  }

  function wire() {
    $('btn-tone-edit').addEventListener('click', () => open().catch(fail));
    $('btn-tone-library').addEventListener('click', () => openLibrary().catch((err) => toast(err.message)));
    $('btn-close-tone').addEventListener('click', () => $('tone-modal').close());
    $('tone-modal').addEventListener('close', () => {
      renderStageNow();
      if (connected() && !frostRecall) refreshGainPanel().catch(() => {});
    });
    $('btn-close-library').addEventListener('click', () => $('library-modal').close());
    $('tone-save').addEventListener('click', save);
    $('tone-undo').addEventListener('click', () => travel('undo'));
    $('tone-redo').addEventListener('click', () => travel('redo'));
    $('tone-revert').addEventListener('click', revert);
    $('btn-bypass').addEventListener('click', bypass);
    $('btn-tap').addEventListener('click', tap);
    refresh();
  }

  return { ask, refresh, presetChanged, status, volume, ctl, solo, wire, previewCapture, openPreview,
    editing: () => view.busy || tools.busy || pending.size > 0, unsaved: () => view.dirty };
})();

window.frostUi = FrostUi;
FrostUi.wire();
