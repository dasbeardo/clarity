// Pass this function to a muted Playwright Chrome page, from the repo root.
// Each clip is a single region of a real build, at one CSS pixel per pixel.
async page => {
  const shots = {
    // viewport width, then [left, top, width, height] for Nick and the fork
    swap: [660, [0, 434, 660, 284], [0, 479, 660, 271]],
    keys: [390, [0, 551, 390, 293], [0, 49, 390, 293]],
    mapping: [760, [19, 118, 722, 315], [0, 317, 760, 250]],
    record: [760, [389, 66, 352, 229], [0, 308, 760, 300]],
    help: [760, [71, 353, 618, 317], [61, 326, 638, 256]],
    drafts: [660, [0, 520, 660, 203], [0, 347, 660, 245]],
  };
  page.setDefaultTimeout(3500);
  for (const [which, version] of ['nick', 'fork'].entries()) {
    for (const [topic, [width, ...clips]] of Object.entries(shots)) {
      const [x, y, w, h] = clips[which];
      await page.setViewportSize({ width, height: 844 });
      await page.goto('http://127.0.0.1:4871/clarity/compare/' + version + '/?topic=' + topic);
      await page.locator('.cm-content').first().waitFor();
      await page.evaluate(() => document.fonts.ready);
      const action = name => page.click('[data-action="' + name + '"]');
      if (topic === 'swap') {
        await page.click('.track-select[aria-label*="horizon"]');
        await page.selectOption('#loop-instrument', 'tines');
      } else if (topic === 'keys' && which) {
        await page.click('#play-expand');
      } else if (topic === 'help') {
        await action('help');
      } else if (topic === 'drafts') {
        await action('starters');
        await page.getByText('Open Starter: Dusk', {exact: true}).click();
      } else if (topic === 'mapping' || topic === 'record') {
        if (!which) {
          await action('commands');
          await page.fill('#command-search', topic === 'mapping' ? 'controller' : 'record');
          if (topic === 'mapping') await page.keyboard.press('Enter');
        } else if (topic === 'mapping') {
          await page.locator('button[aria-label^="Learn MIDI"]').first().click();
        } else {
          await page.click('#record-take');
          await page.waitForTimeout(1100);
          await page.click('#record-take');
        }
      }
      await page.waitForTimeout(450);
      await page.screenshot({ path: 'design/compare/views/' + topic + '-' + version + '.png',
        caret: 'hide', clip: { x, y, width: w, height: h } });
    }
  }
  await page.goto('about:blank');
}
