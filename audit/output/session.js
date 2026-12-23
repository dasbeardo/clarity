async (page) => {
  await page.goto('http://127.0.0.1:4878/docs/');
  const saved = page.waitForEvent('download', { timeout: 60000 });
  const report = await page.evaluate(async () => (await import('/audit/output/probe.js')).run());
  await (await saved).saveAs('phrase.f32');
  return report;
};
