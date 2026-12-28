import { afterEach, expect, it, vi } from 'vitest';
import { rwkvComplete } from '../src/llm/rwkv.js';
import { renderEditorial } from '../src/renderer/editorial.js';
import type { PagePlanning } from '../src/schemas.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('runs two actual requests for four pages and restores out-of-order choices', async () => {
  vi.stubEnv('RWKV_BATCH_SIZE', '2');
  vi.stubEnv('RWKV_BATCH_CONCURRENCY', '2');
  const pending: Array<(r: Response) => void> = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((resolve) => pending.push(resolve))),
  );
  const events: number[] = [];
  const result = rwkvComplete(['a', 'b', 'c', 'd'], {
    onActivity: (b) =>
      events.push((b.ok === undefined ? 1 : -1) * (b.batchIndex + 1)),
  });
  expect(pending).toHaveLength(2);
  expect(events).toEqual([1, 2]);
  for (const batch of [1, 0])
    pending[batch](
      Response.json({
        choices: [1, 0].map((index) => ({
          index,
          text: String(batch * 2 + index),
          finish_reason: 'stop',
        })),
      }),
    );
  expect((await result).map((r) => r.text)).toEqual(['0', '1', '2', '3']);
  expect(events).toEqual([1, 2, -2, -1]);
});

it('escapes slide copy and rejects duplicate point headings', () => {
  const points = [
    { title: 'a', desc: '<script>' },
    { title: 'b', desc: 'y' },
  ];
  const plan = {
    pageType: 'content',
    pageIndex: 2,
    contentBlocks: [
      { type: 'subheading', content: 'lead' },
      { type: 'card', content: points },
    ],
  } as PagePlanning;
  expect(renderEditorial(plan, 'Title', 'Deck')).toContain('&lt;script&gt;');
  points[1].title = 'a';
  expect(renderEditorial(plan, 'Title', 'Deck')).toBeNull();
});

import { listHeadline } from '../src/agent/editor.js';
it('removes contradictory list counts and leaves measurements intact', () => {
  expect(listHeadline('五类风险对应控制动作', 4)).toBe('风险对应控制动作');
  expect(listHeadline('四类风险', 4)).toBe('四类风险');
  expect(listHeadline('退款需要5天', 3)).toBe('退款需要5天');
});

it('streams 300 indexed replies in a single request even with multiple workers', async () => {
  vi.stubEnv('RWKV_BATCH_SIZE', undefined);
  vi.stubEnv('RWKV_BATCH_CONCURRENCY', '2');
  const prompts = Array.from({length:300},(_,i)=>String(i));
  const data = prompts.map((text,index)=>({text,index})).reverse();
  const stream = new TextEncoder().encode('data: '+JSON.stringify({choices:data})+'\r\n\r\ndata: [DONE]\n');
  const fetcher=vi.fn(async (_url,init)=>{
    const body=JSON.parse(init.body);
    expect(body.stream).toBe(true);
    expect(body.prompt).toHaveLength(300);
    return new Response(new ReadableStream({start(c){c.enqueue(stream.slice(0,17));c.enqueue(stream.slice(17));c.close()}}),
      {headers:{'content-type':'text/event-stream'}});
  });
  vi.stubGlobal('fetch',fetcher);
  const parts:string[]=[];
  const replies=await rwkvComplete(prompts,{onDelta:(i,t)=>parts[i]=t});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(parts).toEqual(prompts);
  expect(replies.map(r=>r.text)).toEqual(prompts);
});
