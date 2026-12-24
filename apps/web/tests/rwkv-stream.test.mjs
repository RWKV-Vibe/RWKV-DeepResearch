import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readResearch,
  researchStream,
} from '../src/lib/agents/search/rwkvStream.ts';

test('progress reaches the reader before the report finishes', async () => {
  const gate = Promise.withResolvers();
  const seen = Promise.withResolvers();
  const response = researchStream(
    new AbortController().signal,
    async (_, notify) => {
      notify({ stage: 'search', title: '正在检索' });
      await gate.promise;
      return { message: '报告' };
    },
    () => '检索失败',
  );
  const result = readResearch(response, seen.resolve);
  assert.equal((await seen.promise).title, '正在检索');
  gate.resolve();
  assert.deepEqual(await result, { message: '报告' });
});

test('NDJSON preserves split UTF-8 and fails on missing result or explicit errors', async () => {
  const bytes = new TextEncoder().encode(
    '{"type":"progress","data":{"title":"选证"}}\n{"type":"result","data":"完成"}\n',
  );
  const stream = new ReadableStream({
    start(c) {
      for (const b of bytes) c.enqueue(Uint8Array.of(b));
      c.close();
    },
  });
  const steps = [];
  assert.equal(
    await readResearch(new Response(stream), (s) => steps.push(s.title)),
    '完成',
  );
  assert.deepEqual(steps, ['选证']);
  await assert.rejects(
    readResearch(new Response(''), () => {}),
    /中断/,
  );
  const res = researchStream(
    new AbortController().signal,
    async () => {
      throw new Error('secret');
    },
    () => '检索失败',
  );
  await assert.rejects(
    readResearch(res, () => {}),
    { message: '检索失败' },
  );
});

test('closing a stream aborts pending upstream operations', async () => {
  const closed = Promise.withResolvers();
  const response = researchStream(
    new AbortController().signal,
    async (signal, notify) => {
      notify({ stage: 'search', title: '检索' });
      await new Promise((resolve) =>
        signal.addEventListener('abort', resolve, { once: true }),
      );
      closed.resolve(signal.aborted);
    },
    () => '检索失败',
  );
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  assert.ok(await closed.promise);
});
