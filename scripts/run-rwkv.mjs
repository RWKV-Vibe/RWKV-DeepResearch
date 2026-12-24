// Run against a local RWKV Deep Research server. The API key stays on the server.
import { readResearch } from '../apps/web/src/lib/agents/search/rwkvStream.ts';
import assert from 'node:assert/strict';
const query = process.argv.slice(2).join(' ').trim();
if (!query)
  throw new Error('Usage: node scripts/run-rwkv.mjs "research question"');
const start = Date.now();
const res = await fetch(
  'http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/search',
  {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      stream: true,
      deepResearch: true,
      sources: ['web'],
      chatModel: { providerId: 'rwkv', key: 'rwkv7-g1n-13.3b' },
    }),
  },
);
if (!res.ok)
  throw new Error([res.status, (await res.json()).message].join(' '));
const progress = [];
const data = await readResearch(res, (event) => {
  const item = { elapsedMs: Date.now() - start, ...event };
  progress.push(item);
  if (process.stderr.isTTY)
    console.error(
      item.elapsedMs + 'ms ' + item.title + ' ' + (item.detail || ''),
    );
}).catch((error) => {
  console.error(
    JSON.stringify(
      { query, progress, error: error.message, durationMs: Date.now() - start },
      null,
      2,
    ),
  );
  process.exit(1);
});
assert.ok(data.reportMarkdown && data.research.length);
for (const task of data.research) {
  for (const { source, text } of task.evidence) {
    const original = data.sources[source - 1];
    assert.equal(original.metadata.evidenceType, 'excerpt');
    assert.ok(original.content.includes(text), '原句不在对应来源中');
  }
}
console.error(
  JSON.stringify(
    {
      query,
      progress,
      durationMs: Date.now() - start,
      batches: data.batches,
      urls: data.sources.map((s) => s.metadata.url),
      research: data.research,
    },
    null,
    2,
  ),
);
console.log(data.reportMarkdown);
