import './audio-controls.css';

// A regular Stop only ends the sequence. Make the emergency action
// available even with no loop, a hidden top bar or focus inside an editor.
export function bindAudioControls(engine, silence) {
  const recovery = document.getElementById('resume-audio');
  const panic = document.getElementById('silence');
  engine.onAudioBlocked = blocked => { recovery.hidden = !blocked; };
  recovery.onclick = () => engine.recovery.retry();
  panic.onclick = silence;

  // The native picker may return its change outside the activation
  // gesture. Wake on opening it. A new play gesture can also supersede
  // a request left pending by the browser after a phone interruption.
  document.addEventListener('click', event => {
    if (event.target.closest('#loop-instrument')) engine.recovery.retry();
    if (!recovery.hidden && event.target.closest('#loop-play[aria-label^="Play"], .key-label, .audition-sounds button')) {
      engine.recovery.retry();
    }
  }, true);

  let lastEscape = -Infinity;
  document.addEventListener('keydown', event => {
    if (event.repeat || event.isComposing) return;
    const previous = lastEscape;
    lastEscape = -Infinity;
    if (event.key !== 'Escape') return;
    if (event.timeStamp - previous > 550) {
      lastEscape = event.timeStamp;
      return; // leave the first Escape to the focused control
    }
    event.stopPropagation();
    event.preventDefault();
    silence();
  }, true);
}
