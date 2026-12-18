// A consecutive keyboard step crosses the pedal reservation (CC 64)
// without stopping on it. The scale and the number field use this same map.
export const ccStep = number => number > 64 ? number - 1 : number;
export const ccNumber = step => step >= 64 ? step + 1 : step;
export const ccAt = fraction => ccNumber(Math.round(Math.max(0, Math.min(1, fraction)) * 118));

export function wireScale(scale, marks, select) {
  // Mark every other position and label the five major divisions.
  for (let n = 0; n <= 118; n += 2) {
    const mark = document.createElement('i');
    // Keep major labels on their real CC position beyond the pedal.
    const number = n === 118 ? 119 : n;
    if (number % 30 === 0 || number === 119) mark.dataset.label = String(number);
    const step = n === 90 ? ccStep(number) : n;
    mark.style.left = `${100 * step / 118}%`;
    marks.append(mark);
  }

  // Keep the native range for keyboard and assistive technology. On
  // touch screens a native range drag can require finding its thumb.
  let start;
  const point = event => {
    const rect = scale.getBoundingClientRect();
    if (rect.width) select(ccAt((event.clientX - rect.left) / rect.width));
  };
  scale.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    scale.setPointerCapture(event.pointerId);
    start = { id: event.pointerId, x: event.clientX, y: event.clientY };
  };
  scale.onpointermove = event => {
    if (event.pointerId !== start?.id) return;
    if (!start.dragging) {
      const dx = Math.abs(start.x - event.clientX);
      if (dx < 4 || dx < Math.abs(start.y - event.clientY)) return;
      start.dragging = true;
    }
    point(event);
  };
  scale.onpointerup = event => {
    if (event.pointerId !== start?.id) return;
    point(event);
    start = null;
  };
  scale.onlostpointercapture = scale.onpointercancel = () => { start = null; };
  scale.oninput = () => select(ccNumber(scale.valueAsNumber));
}
