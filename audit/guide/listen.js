// The same matched, dry WAV pairs as the listening study. Only load a phrase
// on demand. Both takes share one clock so a switch never restarts the note.
const find = selector => document.querySelector(selector);
const piece = find('#piece'), play = find('#play'), seek = find('.wave input');
const message = find('#message'), sides = [find('#a'), find('#b')];
const paths = { filament: find('#peaks').getAttribute('d'), lift: 'M2 36.4v1.3M6 18.6v36.8M10 18.6v36.9M14 18.6v36.9M18 18.6v36.8M22 18.6v36.9M26 18.6v36.9M30 18.6v36.8M34 3.9v66.3M38 5.2v63.6M42 8.7v56.7M46 13.2v47.5M50 17.2v39.6M54 20.4v33.2M58 24.3v25.3M62 13.3v47.5M66 15.2v43.7M70 18.6v36.7M74 19.1v35.9M78 19.0v36.0M82 19.0v35.9M86 19.0v35.9M90 19.0v36.0M94 19.0v35.9M98 3.6v66.7M102 5.2v63.6M106 9.1v55.8M110 14.4v45.3M114 17.0v40.1M118 18.8v36.4M122 18.8v36.3M126 19.2v35.6M130 23.2v27.7M134 12.1v49.7M138 12.9v48.2M142 17.2v39.6M146 18.6v36.8M150 11.9v50.2M154 2.9v68.1M158 5.8v62.3M162 10.5v53.1M166 13.9v46.3M170 17.5v39.0M174 18.4v37.2M178 18.4v37.2M182 18.4v37.2M186 18.4v37.2M190 18.4v37.2M194 18.4v37.2M198 18.4v37.1M202 21.8v30.4M206 11.5v50.9M210 12.0v50.0M214 15.5v43.0M218 18.2v37.6M222 18.2v37.6M226 2.9v68.1M230 4.7v64.5M234 8.9v56.3M238 13.1v47.7M242 11.0v52.0M246 3.2v67.6M250 5.1v63.8M254 10.0v54.0M258 14.2v45.7M262 17.8v38.5M266 21.3v31.4M270 25.5v23.0M274 29.7v14.6M278 28.7v16.5M282 18.4v37.1M286 18.4v37.2M290 18.4v37.2M294 18.4v37.2M298 2.5v69.1M302 3.8v66.4M306 7.0v60.0M310 11.6v50.7M314 16.2v41.6M318 18.6v36.9M322 18.6v36.8M326 18.6v36.9M330 18.6v36.9M334 7.4v59.1M338 3.3v67.3M342 8.0v57.9M346 11.6v50.8M350 15.3v43.4M354 3.4v67.2M358 5.6v62.9M362 9.9v54.3M366 13.8v46.4M370 17.1v39.9M374 19.0v36.0M378 19.1v35.8M382 19.0v35.9M386 19.0v35.9M390 4.8v64.3M394 5.3v63.4M398 9.0v56.1M402 13.6v46.7M406 17.1v39.8M410 19.4v35.3M414 19.4v35.2M418 5.3v63.3M422 6.1v61.7M426 9.9v54.1M430 14.0v45.9M434 17.5v39.0M438 19.3v35.5M442 18.4v37.3M446 4.8v64.3M450 6.8v60.4M454 9.8v54.4M458 14.2v45.7M462 17.9v38.1M466 18.8v36.4M470 18.8v36.3M474 18.8v36.4M478 18.8v36.3M482 18.8v36.3M486 18.8v36.4M490 18.8v36.3M494 18.8v36.4M498 18.8v36.4M502 18.9v36.3M506 18.8v36.4M510 18.8v36.4M514 18.9v36.3M518 18.8v36.3M522 22.0v30.0M526 26.0v22.0M530 29.9v14.2M534 28.9v16.2M538 18.6v36.8M542 18.6v36.9M546 18.6v36.9M550 18.6v36.8M554 2.0v70.0M558 3.3v67.4M562 8.3v57.4M566 11.5v51.0M570 14.9v44.2M574 2.8v68.4M578 5.3v63.4M582 9.2v55.5M586 12.7v48.5M590 17.1v39.8M594 20.4v33.2M598 24.4v25.2M602 28.6v16.8M606 32.6v8.8M610 36.4v1.3M614 36.4v1.3M618 36.4v1.3M622 36.4v1.3M626 36.4v1.3M630 36.4v1.3M634 36.4v1.3M638 36.4v1.3' };
let ctx, live, pending, position = 0, selected = 0, frame;
const cache = new Map();
const time = seconds => '0:' + String(Math.floor(seconds)).padStart(2, '0');
const current = () => live ? Math.min(+seek.max, Math.max(0, ctx.currentTime - live.start)) : position;

function display() {
  const seconds = current();
  seek.value = seconds;
  find('.wave').style.setProperty('--position', (100 * seconds / seek.max) + '%');
  find('#clock').textContent = time(seconds) + ' / ' + time(+seek.max);
  if (live) frame = requestAnimationFrame(display);
}

function stop(reset = false) {
  position = reset ? 0 : current();
  pending?.abort();
  pending = null;
  cancelAnimationFrame(frame);
  const old = live;
  live = null;
  if (old) {
    for (const { src, gain } of old.nodes) {
      src.onended = null;
      gain.gain.cancelScheduledValues(ctx.currentTime);
      gain.gain.setTargetAtTime(0, ctx.currentTime, .003);
      src.stop(ctx.currentTime + .02);
    }
  }
  play.textContent = 'Play';
  display();
}

async function start() {
  const request = pending = new AbortController();
  const id = piece.value;
  play.textContent = 'Cancel';
  message.textContent = 'Loading both takes…';
  try {
    ctx ??= new AudioContext();
    await ctx.resume();
    if (request !== pending) return;
    const buffers = cache.get(id) ?? await Promise.all([0, 1].map(async side => {
      const response = await fetch('../six-voices/' + id + side + '.wav', { signal: request.signal });
      if (!response.ok) throw Error('Missing take');
      return ctx.decodeAudioData(await response.arrayBuffer());
    }));
    if (request !== pending) return;
    cache.set(id, buffers);
    if (position >= +seek.max) position = 0;
    const when = ctx.currentTime + .025;
    const nodes = buffers.map((buffer, i) => {
      const src = ctx.createBufferSource(), gain = ctx.createGain();
      src.buffer = buffer;
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(+(i === selected), when + .004);
      src.connect(gain).connect(ctx.destination);
      return { src, gain };
    });
    live = { nodes, start: when - position };
    nodes[0].src.onended = () => { if (live?.nodes === nodes) stop(true); };
    for (const { src } of nodes) src.start(when, position);
    pending = null;
    play.textContent = 'Pause';
    message.textContent = 'Switch takes while it plays. Both follow the same clock.';
    display();
  } catch {
    if (request !== pending) return;
    stop();
    message.textContent = 'Couldn’t load this pair. Try again or open the blind listening study.';
  }
}

play.onclick = () => {
  if (pending || live) {
    stop();
    message.textContent = 'Press Play to continue.';
  } else start();
};
sides.forEach((button, i) => button.onclick = () => {
  selected = i;
  sides.forEach((el, j) => el.setAttribute('aria-pressed', String(i === j)));
  live?.nodes.forEach(({ gain }, j) => {
    const t = ctx.currentTime;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setTargetAtTime(+(i === j), t, .003);
  });
});
piece.onchange = () => {
  stop(true);
  seek.max = piece.value === 'lift' ? '10.5' : '10';
  find('#peaks').setAttribute('d', paths[piece.value]);
  message.textContent = 'Press Play to compare this phrase.';
  display();
};
let resume = false;
seek.oninput = () => {
  const target = +seek.value;
  if (live || pending) { resume = true; stop(); }
  position = target;
  display();
};
seek.onchange = () => {
  if (resume) start();
  resume = false;
};
function leave() {
  resume = false;
  stop(true);
  message.textContent = 'Press Play to hear the comparison.';
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); });
window.addEventListener('pagehide', leave);
find('#copy').onclick = async () => {
  const text = find('#prompt');
  try {
    await navigator.clipboard.writeText(text.textContent);
    find('#copied').textContent = 'Copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(text);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    find('#copied').textContent = 'Text selected. Choose Copy.';
  }
};
