// Run against a local web server. No search or inference credentials required.
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
const url = 'http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/rwkv-pdf';
const submit = (data) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
const source = 'https://example.org/report';
const pair = '全年设备产销分别完成21万台和18万台，同比分别增长5%和3%。';
const payload = {
  asked: '设备产销情况如何？请核实来源。',
  quick: false,
  summary: pair,
  sources: [
    { title: '未引用', url: 'https://example.org/other' },
    { title: '统计公报', url: source },
  ],
  research: [
    {
      question: '产量和销量',
      answer: pair,
      evidence: [{ source: 2, text: pair }],
    },
  ],
};
assert.equal((await fetch(url)).status, 405);
assert.equal((await submit({ ...payload, sources: [] })).status, 422);
assert.equal(
  (
    await submit({
      ...payload,
      sources: [{ title: '', url: 'javascript:alert(1)' }],
    })
  ).status,
  400,
);
async function inspect(data) {
  const response = await submit(data);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.match(response.headers.get('content-type'), /application\/pdf/);
  const doc = await getDocument({
    data: new Uint8Array(await response.arrayBuffer()),
    isEvalSupported: false,
  }).promise;
  try {
    let text = '';
    const links = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const lines = (await page.getTextContent()).items
        .map((it) => it.str)
        .join('')
        .replace(/\s/g, '');
      assert.ok(lines.length > 8, 'empty page ' + i);
      text += lines.normalize('NFKC');
      links.push(
        ...(await page.getAnnotations()).map((a) => a.url).filter(Boolean),
      );
    }
    assert.ok(links.includes(source));
    assert.ok(links.every((link) => link === source));
    assert.ok(text.includes('统计公报') && !text.includes('未引用'));
    return { text, count: doc.numPages };
  } finally {
    await doc.destroy();
  }
}
const report = await inspect(payload);
assert.match(report.text, /产量21万台增[长⻓]5%销量18万台增[长⻓]3%/);
const long = await inspect({
  ...payload,
  quick: true,
  summary: '',
  research: [
    {
      question: '原文',
      answer: '',
      evidence: [{ source: 2, text: '跨页测试。'.repeat(900) + '最后一行。' }],
    },
  ],
});
assert.ok(long.count > 1);
assert.equal(long.text.split('试').length, 901);
assert.ok(long.text.includes('最后一行。'));
console.log('PDF verified:', report.count, long.count);
const article = await inspect({
  ...payload,
  research: [
    {
      question: '策略选择',
      answer: '先识别需求变化，再评估产量。',
      evidence: [{ source: 2, text: '网页摘录不应重复进入正文。' }],
    },
  ],
});
assert.ok(article.text.includes('先识别需求变化'));
assert.ok(!article.text.includes('网页摘录'));
