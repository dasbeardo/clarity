/**
 * One line in the status area under the editor, for what just happened to
 * the document ("Opened a shared instrument. Your work is kept as ...") with
 * a text action or two, such as "go back". Never a browser dialog.
 */
let hideTimer = null;
let inlineNotice = null;

export function showNotice(message, { actions = [], timeout = 0, near } = {}) {
  hideNotice();
  let el = document.getElementById('doc-notice');
  if (!el) return;
  // On phones the editor may be scrolled entirely above the controls.
  // Keep Undo beside the changed setting in that case.
  const pane = near?.closest('.container');
  if (pane && el.parentElement.getBoundingClientRect().bottom < pane.getBoundingClientRect().top + 36) {
    inlineNotice = el = document.createElement('div');
    el.className = 'control-notice';
    el.setAttribute('role', 'status');
    near.after(el);
  }
  const text = document.createElement('span');
  text.className = 'doc-notice-text';
  text.textContent = message;
  el.append(text);
  for (const { label, run } of [...actions, ...(timeout ? [] : [{ label: 'dismiss', run: () => {} }])]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      hideNotice();
      run();
    });
    el.append(button);
  }
  el.hidden = false;
  if (timeout) hideTimer = setTimeout(hideNotice, timeout);
  // A newer notice may already own this space when the next edit arrives.
  return () => { if (el.isConnected && text.parentNode === el) hideNotice(); };
}

export function hideNotice() {
  clearTimeout(hideTimer);
  inlineNotice?.remove();
  inlineNotice = null;
  const el = document.getElementById('doc-notice');
  if (el) {
    el.hidden = true;
    el.replaceChildren();
  }
}
