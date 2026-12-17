/**
 * One line in the status area under the editor, for what just happened to
 * the document ("Opened a shared instrument. Your work is kept as ...") with
 * a text action or two, such as "go back". Never a browser dialog.
 */
let hideTimer = null;

export function showNotice(message, { actions = [], timeout = 0 } = {}) {
  const el = document.getElementById('doc-notice');
  if (!el) return;
  clearTimeout(hideTimer);
  el.replaceChildren();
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
}

export function hideNotice() {
  clearTimeout(hideTimer);
  const el = document.getElementById('doc-notice');
  if (el) {
    el.hidden = true;
    el.replaceChildren();
  }
}
