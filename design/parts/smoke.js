async page => {
  // Run only in an isolated Playwright context. The browser uses real Web Audio
  // graphs, with an analyser and a permanent zero gain before the destination.
  if (!['127.0.0.1','localhost','labs.bdsg.nl'].includes(new URL(page.url()).hostname))
    throw Error('Open the isolated Parts page in a test context first.');
  const start = new URL(page.url());
  start.search = ''; start.hash = '';
  if (!start.pathname.endsWith('/parts/')) throw Error('Expected a Parts URL');
  const logs = [];
  const by = q => page.locator(q).first();
  const hit = async q => by(q)[await page.evaluate(()=>navigator.maxTouchPoints) ? 'tap':'click']({timeout:3000});
  const check = (value, detail) => { if (!value) throw Error(detail); };
  await page.addInitScript(() => {
    if (window.studyProbe) return;
    const probe = window.studyProbe = { worklets: [], errors: [] };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function(dest, ...args) {
      if (dest !== this.context.destination) return connect.call(this, dest, ...args);
      const mute = this.context.createGain();
      mute.gain.value = 0;
      const meter = this.context.createAnalyser();
      connect.call(this, meter);
      connect.call(meter, mute);
      connect.call(mute, dest);
      probe.peak = () => {
        const samples = new Float32Array(2048);
        meter.getFloatTimeDomainData(samples);
        return Math.max(...samples.map(Math.abs));
      };
      return dest;
    };
    if (window.AudioWorkletNode) window.AudioWorkletNode = new Proxy(window.AudioWorkletNode, {
      construct(cls, args) {
        probe.worklets.push(args[1]);
        const node = new cls(...args);
        node.addEventListener('processorerror', () => probe.errors.push(args[1]));
        return node;
      }
    });
    addEventListener('error', e => probe.errors.push(e.message));
    addEventListener('unhandledrejection', e => probe.errors.push(String(e.reason)));
  });
  try {
    for (const engine of ['new','classic']) {
      await page.goto(start.href+'?engine='+engine);
      await hit('#reset');
      await hit('#play');
      await page.waitForFunction(() => window.studyProbe.peak?.() > .001, null, {timeout:8000});
      const wide = await by('#sheet').isVisible();
      if(wide){
        await page.keyboard.down('2');
        await page.waitForTimeout(440);
        check(await by('#state').innerText()==='trial','Audition key did not preview');
        await page.keyboard.up('2');
        check(await by('#state').innerText()==='score' && !await by('#cancel').isVisible(),'Comparison left a hidden trial');
        await page.keyboard.press('b');
        check(await by('#track-name').innerText()==='chords','Destination key missed B');
        await page.keyboard.press('a');
        await page.keyboard.press('1');
        check(await by('#sound-field span').innerText()==='tines', 'Score lost its trial instrument');
      }else await hit('#try');
      check(await by('#state').innerText() === 'trial', 'Tape did not latch');
      await hit('#keep');
      check(await by('#before').innerText() === 'tines', 'Keep lost Tines');
      await hit('#undo');
      check(await by('#before').innerText() === 'lantern', 'Undo lost Lantern');
      await hit('[data-design=margin]');
      await hit('[data-piece=notes]');
      await hit('#drop-lines button');
      check(await by('#state').innerText() === 'trial', 'Margin did not try notes');
      await hit('#cancel');
      await hit('[data-design=dial]');
      await hit('[data-mode=sound]');
      if(wide) await hit('[data-source="2"]');else await by('#from').selectOption('2');
      await hit('#keep');
      await hit('#score');
      const text = await by('#content pre').textContent();
      check(text.includes('track melody\n    instrument reed'), 'Score did not take Reed');
      await page.waitForSelector('#content a[href*="#doc="]');
      const result = await page.evaluate(() => ({
        nodes: [...new Set(studyProbe.worklets)], errors: studyProbe.errors,
        width: innerWidth, scrollWidth: document.documentElement.scrollWidth
      }));
      logs.push({engine,...result});
      check(result.errors.length===0 && result.width === result.scrollWidth, JSON.stringify(result));
      check(result.nodes.includes('clarity-h1'), 'h1 did not start');
      check(result.nodes.includes('clarity-reverb') === (engine==='new'), 'Wrong engine');
      await hit('#content a');
      await page.waitForFunction(text => window.clarityEditor?.state.doc.toString().trim() === text.trim(), text, {timeout:6500});
      // Let the editor finish registering its own h1 processor before navigating away.
      await page.waitForTimeout(1200);
      check(await page.evaluate(() => !studyProbe.errors.length), 'The editor reported an error');
    }
  } finally {
    await page.goto('about:blank');
  }
  return logs;
}
