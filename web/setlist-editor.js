'use strict';

// Editing songs and parts, and stepping through them.

function commitSetlistEdit(message) {
  saveMobileSetlist();
  renderMobileSetlist();
  saveStageSelection();
  renderSetlistEditor();
  $('setlist-editor-status').textContent = message;
}

function renderSetlistEditor() {
  const song = state.songSetlist[state.slSongIdx];
  $('edit-song-input').value = song.song;
  $('edit-song-delete').disabled = state.songSetlist.length <= 1;
  const editor = song.parts.map((part, idx) => {
    const row = document.createElement('form');
    row.className = 'editor-row settings-group';
    const fields = document.createElement('div');
    fields.className = 'editor-fields nam-columns nam-fields';
    const nameLabel = document.createElement('label');
    nameLabel.textContent = '파트 이름';
    const name = document.createElement('input');
    name.className = 'field';
    name.value = part.label;
    name.maxLength = 40;
    name.required = true;
    nameLabel.append(name);
    const presetLabel = document.createElement('label');
    presetLabel.textContent = '프리셋';
    const preset = document.createElement('select');
    preset.className = 'field';
    for (let slot = 1; slot <= instrumentPresetCount(); slot++) {
      preset.add(new Option(mSlotTitle(slot), slot));
    }
    if (part.slot > instrumentPresetCount()) preset.add(new Option(mSlotTitle(part.slot), part.slot));
    preset.value = String(part.slot);
    presetLabel.append(preset);
    fields.append(nameLabel, presetLabel);

    const actions = document.createElement('div');
    actions.className = 'button-row';
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'button small primary';
    save.textContent = '저장';
    actions.append(save);
    for (const [offset, text] of [[-1, '위로'], [1, '아래로']]) {
      const destination = idx + offset;
      const move = document.createElement('button');
      move.type = 'button';
      move.className = 'button small';
      move.textContent = text;
      move.setAttribute('aria-label', `${part.label} ${text} 이동`);
      move.disabled = destination < 0 || destination >= song.parts.length;
      move.addEventListener('click', () => {
        [song.parts[destination], song.parts[idx]] = [song.parts[idx], song.parts[destination]];
        if (state.slPartIdx === idx) state.slPartIdx = destination;
        else if (state.slPartIdx === destination) state.slPartIdx = idx;
        commitSetlistEdit('파트 순서를 저장했습니다.');
      });
      actions.append(move);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'button small';
    remove.textContent = '삭제';
    remove.setAttribute('aria-label', `${part.label} 삭제`);
    remove.disabled = song.parts.length === 1;
    remove.addEventListener('click', () => {
      song.parts.splice(idx, 1);
      if (state.slPartIdx > idx) state.slPartIdx--;
      commitSetlistEdit('파트를 삭제했습니다.');
    });
    row.addEventListener('submit', (event) => {
      event.preventDefault();
      const label = name.value.trim();
      if (!label) return;
      const slot = Number(preset.value);
      const replacedTone = part.tone && slot !== part.slot;
      if (replacedTone) delete part.tone;
      part.label = label;
      part.slot = slot;
      commitSetlistEdit(replacedTone ? '파트를 저장하고 이전 프리셋의 NAM 연결을 해제했습니다.' : '파트를 저장했습니다.');
    });
    actions.append(remove);
    row.append(fields, actions);
    return row;
  });
  $('m-sl-list').replaceChildren(...editor);
}

function stepMobileSetlist(direction) {
  const { song, part } = adjacentPart(direction);
  activateMobileSongPart(song, part);
  $('m-sl-parts-strip').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
}
