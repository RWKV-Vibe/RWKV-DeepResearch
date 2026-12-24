import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 900 },
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + (process.env.PORT || 3000) + '/rwkv');
  const input = page.getByLabel('搜索问题');
  await input.waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: '/tmp/rwkv-desktop.png' });
  const center = await page.locator('form').boundingBox();
  assert.ok(Math.abs(center.y + center.height / 2 - 450) < 80);
  assert.ok(Math.abs(center.x + center.width / 2 - 683) < 4);
  assert.equal(await page.locator('header').innerText(), '');
  const deep = process.argv.includes('--deep');
  if (deep) await page.getByText('深入分析', { exact: true }).click();
  await input.fill(process.env.QUESTION || '为什么月球总是同一面朝向地球？');
  // Exercise cancellation and server error handling before making a live request.
  await page.route(
    '**/api/search',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 500));
      await route.abort().catch(() => {});
    },
    { times: 1 },
  );
  const request = page.waitForRequest('**/api/search');
  await page.getByLabel('开始搜索').click();
  await request;
  await page.getByRole('button', { name: '停止' }).click();
  await page.getByLabel('开始搜索').waitFor();
  await page.route(
    '**/api/search',
    (route) => route.fulfill({ status: 502, json: { message: '检索失败' } }),
    { times: 1 },
  );
  await page.getByLabel('开始搜索').click();
  await page.getByText('重试', { exact: true }).waitFor();
  const pending = page.waitForResponse((r) => r.url().endsWith('/api/search'), {
    timeout: 180000,
  });
  await page.getByText('重试', { exact: true }).click();
  const response = await pending;
  const progress = page.getByRole('region', { name: '搜索过程' });
  await progress
    .locator('[data-stage=search]')
    .first()
    .waitFor({ state: 'attached', timeout: 60000 });
  assert.equal(await page.locator('article').count(), 0);
  assert.ok(await page.getByRole('button', { name: '停止' }).isVisible());
  assert.equal(response.status(), 200);
  await progress
    .locator('[data-stage=read]')
    .first()
    .waitFor({ state: 'attached', timeout: 60000 });
  await page.screenshot({
    path: deep ? '/tmp/rwkv-live-deep.png' : '/tmp/rwkv-live-quick.png',
  });
  const article = page.locator('article');
  await article.waitFor({ timeout: 180000 });
  const stages = await progress
    .locator('[data-stage]')
    .evaluateAll((nodes) => nodes.map((el) => el.dataset.stage));
  for (const stage of [
    'start',
    'questions',
    'search',
    'read',
    'rank',
    'select',
    'evidence',
    'write',
    'finish',
    ...(deep ? ['plan'] : []),
  ]) {
    assert.ok(stages.includes(stage), stage);
  }
  assert.ok(await article.locator('blockquote').count());
  console.log(stages.length, (await article.innerText()).slice(0, 240));
  const reportBox = await article.boundingBox();
  assert.ok(
    (await progress.boundingBox()).y < reportBox.y &&
      reportBox.y < (await page.locator('form').boundingBox()).y,
  );
  const first = progress.locator('summary').first();
  await first.click();
  assert.ok(await progress.locator('[data-stage=start]').isVisible());
  await first.click();
  assert.ok(!(await progress.locator('[data-stage=start]').isVisible()));
  const dock = await page.locator('form').boundingBox();
  assert.ok(dock.y + dock.height > 760);
  await page.screenshot({ path: '/tmp/desktop-report.png' });
  await page.getByText('检索记录与全部来源').click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const pdf = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出 PDF' }).click();
  const exported = await pdf;
  assert.match(exported.suggestedFilename(), /\.pdf$/);
  const { readFile } = await import('node:fs/promises');
  assert.equal(
    (await readFile(await exported.path())).subarray(0, 5).toString(),
    '%PDF-',
  );
  await exported.saveAs(deep ? '/tmp/rwkv-report.pdf' : '/tmp/rwkv-quick.pdf');
  const download = page.waitForEvent('download');
  await page.getByText('下载 Markdown', { exact: true }).click();
  assert.equal(
    (await download).suggestedFilename(),
    exported.suggestedFilename().replace(/\.pdf$/, '.md'),
  );
  await (
    await download
  ).saveAs(deep ? '/tmp/rwkv-report.md' : '/tmp/rwkv-quick.md');
  if (deep) {
    const md = await readFile('/tmp/rwkv-report.md', 'utf8');
    assert.ok(md.includes('执行摘要'));
    assert.ok(await article.locator('section h2').count());
    assert.ok(stages.includes('expand'));
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({
    path: deep ? '/tmp/rwkv-deep.png' : '/tmp/rwkv-quick.png',
    fullPage: true,
  });
  await page.getByLabel('搜索新问题').click();
  assert.equal(await input.inputValue(), '');
  assert.equal(await article.count(), 0);
  assert.equal(await page.locator('header').innerText(), '');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
