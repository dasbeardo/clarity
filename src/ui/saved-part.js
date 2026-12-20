import { capturePart, savedSource } from '../editor/saved-part.js';

// The study build adds the parts.editor namespace. Keep the score readable
// even when clipboard access is denied or the browser won't persist a draft.
const key = 'clarity.saved-part.v1';
function describe(track, names) {
  const timing = track.length + (track.length === 1 ? ' step' : ' steps') + ' at 1/' + 1 / track.step;
  const sound = [track.originalName ?? track.instrument, ...names].join(' · ');
  return track.name + ' · ' + timing + '\nSound · ' + sound;
}

export function createSavedPart({ doc, selection, track, use }) {
  const button = document.createElement('button');
  button.id = 'tape-saved';
  button.textContent = 'saved';
  button.hidden = true;
  button.setAttribute('aria-haspopup', 'dialog');
  const dialog = document.createElement('dialog');
  dialog.id = 'part-copy';
  dialog.setAttribute('aria-labelledby', 'part-title');
  dialog.innerHTML = `
    <header><h2 id="part-title">Saved part</h2><button class="dismiss">close</button></header>
    <section class="stored">
      <h3>Saved in this browser</h3>
      <p class="saved"></p>
      <p class="changes"></p>
      <button class="use"></button>
      <button class="copy">copy score</button>
      <details><summary>score text</summary><textarea readonly aria-label="Saved part score" rows="7"></textarea></details>
    </section>
    <section class="written">
      <h3>From the score</h3>
      <p class="capture"></p>
      <button class="save"></button>
    </section>
    <p class="status" role="status"></p>
    <button class="restore" hidden>undo replacement</button>
    <footer>Tempo, levels and effects on master stay with the receiving score.</footer>`;
  document.body.append(dialog);
  const find = selector => dialog.querySelector(selector);
  const save = find('.save');
  const usePart = find('.use');
  const status = find('.status');
  const text = find('textarea');
  const restore = find('.restore');
  let captured, saved, source, previous;

  function showSaved() {
    source = null;
    find('.stored').hidden = !saved;
    find('details').open = false;
    text.value = saved || '';
    find('.written').hidden = captured?.text === saved;
    save.textContent = saved ? 'replace saved part' : 'save part';
    if (!saved) return;
    try {
      source = savedSource(saved, doc());
      find('.saved').textContent = describe(source, source.dependencies);
      find('.changes').textContent = source.moves.length ? 'New names for sound\n' + source.moves.join(', ').replaceAll(' → ', '\u00a0→\u00a0') : '';
      usePart.textContent = 'try on ' + track().name;
    } catch {
      find('.saved').textContent = 'This copy cannot be played. Review the score text.';
      find('.changes').textContent = '';
    }
    usePart.hidden = !source;
  }

  button.onclick = () => {
    captured = saved = previous = null;
    restore.hidden = true;
    status.textContent = '';
    const range = selection();
    find('.written h3').textContent = range.empty ? 'Written track' : 'Selected lines';
    try {
      captured = capturePart(doc(), track().name, range);
      find('.capture').textContent = describe(captured.track, captured.dependencies);
    } catch (error) {
      find('.capture').textContent = error.message;
    }
    save.hidden = !captured;
    try { saved = localStorage.getItem(key); }
    catch { status.textContent = 'Browser storage unavailable.'; }
    showSaved();
    dialog.showModal();
  };
  find('.dismiss').onclick = () => dialog.close();
  function store(next, undoing) {
    try {
      if (localStorage.getItem(key) !== saved) {
        status.textContent = 'The saved part changed elsewhere. Reopen Saved to review it.';
        return;
      }
      localStorage.setItem(key, next);
    } catch {
      status.textContent = 'Could not save in this browser.';
      return;
    }
    previous = undoing ? null : saved;
    restore.hidden = !previous;
    saved = next;
    showSaved();
    status.textContent = undoing ? 'Previous part restored.' : 'Saved. The score is unchanged.';
    (source ? usePart : save).focus();
  }
  save.onclick = () => store(captured.text, false);
  restore.onclick = () => store(previous, true);
  usePart.onclick = () => {
    dialog.close();
    use(source);
  };
  find('.copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(text.value);
      status.textContent = 'Score copied.';
    } catch {
      find('details').open = true;
      text.focus();
      text.select();
      status.textContent = 'Copy the selected score text.';
    }
  };
  return {
    button,
    close() {
      dialog.close();
      button.hidden = true;
      captured = saved = source = previous = null;
      text.value = '';
    },
  };
}
