import { afterEach, expect, it, vi } from 'vitest';
import {
  publicTopic,
  research,
  evidenceFrom,
  packet,
  sourcesFor,
  cleanPlan,
  auditPage,
} from '../src/agent/research.js';
import { editCopy } from '../src/agent/editor.js';
import { chatJSON } from '../src/llm/client.js';
import type { PagePlanning, Outline, OutlineItem } from '../src/schemas.js';
vi.mock('../src/llm/client.js', () => ({ chatJSON: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
const text = '预计2027年DRAM合约价格可能上涨38%，但取决于晶圆供给情况。';
const data = {
  sources: [
    { metadata: { url: 'https://example.org/source', title: 'DRAM研究' } },
    { metadata: { url: 'javascript:alert(1)', title: 'DRAM研究' } },
    {
      metadata: {
        url: 'https://example.net',
        title: 'DRAM 2027 供给',
        evidenceType: 'excerpt',
      },
      content:
        '2027年新增DRAM产能能否释放仍受设备交付周期影响，需要观察各厂实际投片情况。',
    },
    {
      metadata: {
        url: 'https://example.com',
        title: 'DRAM 2027 供需',
        evidenceType: 'snippet',
      },
      content:
        '2027年DRAM合约价格可能有变化，但这是搜索摘要而非已读取的原文，不应加入。',
    },
  ],
  research: [
    {
      question: '价格',
      evidence: [
        { source: 1, text },
        {
          source: 2,
          text: 'DRAM 2027 javascript url must never pass through.',
        },
        { source: 1, text: text + '转载' },
        { source: 1, text: '人形机器人2022年产量，旧资料和本文并不相关。' },
      ],
    },
  ],
};
const evidence = evidenceFrom(data, ['DRAM'], '2027年走势');
it('filters off-year passages, copies, unsafe links and snippets, recovers original passages', () => {
  expect(evidence.map((e) => e.url)).toEqual([
    'https://example.org/source',
    'https://example.net/',
  ]);
});
it('keeps private briefs out of the public research query', async () => {
  for (const q of [
    '不要联网',
    '仅根据材料',
    '保密资料',
    'sk-123456789',
    'https://example.com',
  ])
    expect(publicTopic(q, 'topic')).toBe('');
  expect(publicTopic('客户数据\n客户编号1008', '芯片市场')).toBe('芯片市场');
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  await research('', vi.fn());
  expect(fetch).not.toHaveBeenCalled();
});
it('consumes real search event shape across byte boundaries with quality mode', async () => {
  const bytes = new TextEncoder().encode(
    JSON.stringify({ type: 'progress', data: { title: '调查' } }) +
      '\n' +
      JSON.stringify({ type: 'result', data }),
  );
  const fetch = vi.fn().mockResolvedValue(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(bytes.slice(0, 39));
          c.enqueue(bytes.slice(39));
          c.close();
        },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetch);
  const progress = vi.fn();
  expect(await research('2027年走势', progress, ['DRAM'])).toEqual(evidence);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    deepResearch: true,
    optimizationMode: 'quality',
    stream: true,
  });
  expect(progress.mock.calls.at(-1)?.[1]).toBe('done');
});
it('reports unavailable search with no fabricated source', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('', { status: 503 })),
  );
  const progress = vi.fn();
  expect(await research('研究', progress)).toEqual([]);
  expect(progress.mock.calls.at(-1)?.[1]).toBe('error');
});
it('keeps research in prompts and removes citations from slides and notes', () => {
  const item = { evidenceIds: [1, 98] } as OutlineItem;
  expect(packet(item, evidence)).toContain(text);
  expect(packet(item, evidence)).not.toContain('设备交付周期');
  const plan = {
    title: '趋势[1]',
    speakerNotes: '讲稿\n\n[1] 资料\nhttps://example.org\n原文',
    contentBlocks: [
      {
        type: 'card',
        content: [{ title: '需求【2】', desc: '营收增长12%[1, 2]' }],
      },
    ],
  } as PagePlanning;
  cleanPlan(plan);
  expect(plan.speakerNotes).toBe('讲稿');
  expect(plan.title).toBe('趋势');
  expect(plan.contentBlocks[0].content).toEqual([
    { title: '需求', desc: '营收增长12%' },
  ]);
});
it('rechecks only pages with unsupported quantities and ignores made-up reference IDs', async () => {
  const outline = {
    title: '主题',
    items: [{}, { evidenceIds: [1] }, { evidenceIds: [1] }],
  } as Outline;
  const plans = [2, 3].map(
    (pageIndex) =>
      ({ pageIndex, pageType: 'content', contentBlocks: [] }) as PagePlanning,
  );
  const page = (pageIndex: number, rate: number) => ({
    pageIndex,
    title: '供给变化',
    lead: '机构预计上涨' + rate + '%',
    notes: '解释'.repeat(70),
    points: ['供给', '库存', '备选'].map((title) => ({
      title,
      desc: '需要核对库存变化和供给条件。'.repeat(3),
    })),
    evidenceIds: [1, 999],
  });
  vi.mocked(chatJSON)
    .mockResolvedValueOnce({ pages: [page(2, 99), page(3, 38)] })
    .mockResolvedValueOnce({ pages: [page(2, 38)] });
  await editCopy(plans, outline, '研究', 'zh', vi.fn(), evidence);
  expect(chatJSON).toHaveBeenCalledTimes(2);
  expect(
    JSON.parse(vi.mocked(chatJSON).mock.calls[1][0][1].content).drafts.map(
      (p: any) => p.pageIndex,
    ),
  ).toEqual([2]);
  expect(outline.items[1].evidenceIds).toEqual([1]);
  expect(auditPage(plans[0], evidence, '')).toEqual([]);
  expect(JSON.stringify(plans)).not.toContain('99%');
});

it('checks direction for a percentage in a compound forecast', () => {
  const plan = {
    pageType: 'metrics',
    title: 'NAND下跌24%',
    contentBlocks: [],
  } as PagePlanning;
  expect(auditPage(plan, [], '分别上涨38%、96%和24%')).toContain(
    '涨跌方向与原文相反 24%',
  );
});
it('uses a compact retry after no readable originals', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'error', data: 'none' })),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ type: 'result', data })),
    );
  vi.stubGlobal('fetch', fetch);
  expect(await research('分析2027年DRAM走势', vi.fn(), ['DRAM'])).toEqual(
    evidenceFrom(data, ['DRAM'], '分析2027年DRAM走势'),
  );
  expect(JSON.parse(fetch.mock.calls[1][1].body).query).toBe('DRAM 2027');
});
it('does not export drafts if review and isolated rewrite fail', async () => {
  const outline = {
    title: '主题',
    items: [{}, { evidenceIds: [1] }],
  } as Outline;
  const plans = [
    {
      pageIndex: 2,
      pageType: 'content',
      speakerNotes: '讲稿'.repeat(90),
      contentBlocks: [],
    } as PagePlanning,
  ];
  vi.mocked(chatJSON)
    .mockRejectedValueOnce(Error('timeout'))
    .mockRejectedValueOnce(Error('timeout'));
  await expect(
    editCopy(plans, outline, '研究', 'zh', vi.fn(), evidence),
  ).rejects.toThrow('已停止导出');
});

import { assignPassages } from '../src/agent/research.js';
it('routes matching excerpts if the outline omits IDs, without attaching unrelated material', () => {
  const item = {
    title: 'DRAM价格',
    purpose: '预计上涨38%',
    pageType: 'metrics',
  } as OutlineItem;
  assignPassages(item, evidence);
  expect(item.evidenceIds?.[0]).toBe(1);
  const other = {
    title: '运动员',
    purpose: '田径赛场',
    pageType: 'content',
  } as OutlineItem;
  assignPassages(other, evidence);
  expect(other.evidenceIds).toEqual([]);
});

it('can rewrite a rejected page without carrying the bad draft back into context', async () => {
  const outline = {
    title: '主题',
    items: [{}, { evidenceIds: [1] }],
  } as Outline;
  const plan = {
    pageIndex: 2,
    pageType: 'content',
    speakerNotes: '讲稿'.repeat(80),
    contentBlocks: [],
  } as PagePlanning;
  const page = {
    pageIndex: 2,
    title: '供需变化',
    lead: '未经支持的数值99%',
    notes: '讲稿'.repeat(70),
    points: ['供给', '库存', '决策'].map((title) => ({
      title,
      desc: '库存、产能与供给节奏需要结合验证。'.repeat(3),
    })),
    evidenceIds: [1],
  };
  vi.mocked(chatJSON)
    .mockResolvedValueOnce({ pages: [page] })
    .mockResolvedValueOnce({ pages: [page] })
    .mockResolvedValueOnce({
      pages: [{ ...page, lead: '供给紧张取决于产能释放' }],
    });
  await editCopy([plan], outline, '研究', 'zh', vi.fn(), evidence);
  expect(JSON.stringify(vi.mocked(chatJSON).mock.calls[2][0])).not.toContain(
    '未经支持的数值',
  );
  expect(JSON.stringify(plan)).not.toContain('99%');
  expect(plan.contentBlocks[1].content).toBe('供给紧张取决于产能释放');
});

import { factCheck } from '../src/agent/fact-check.js';
it('limits cross-page checks to validated text changes on a cited page', async () => {
  const outline = { items: [{}, { evidenceIds: [1] }] } as Outline;
  const plan = {
    pageIndex: 2,
    pageType: 'metrics',
    speakerNotes: '讲稿'.repeat(70),
    contentBlocks: [
      {
        type: 'card',
        content: ['价格', '供给', '验证'].map((title) => ({
          title,
          desc: '库存、产能与供给节奏需要结合验证。'.repeat(3),
        })),
      },
      { type: 'subheading', content: '价格已经上涨38%' },
    ],
  } as PagePlanning;
  vi.mocked(chatJSON).mockResolvedValueOnce({
    corrections: [
      { pageIndex: 2, before: '价格已经上涨38%', after: '价格预计上涨38%' },
      { pageIndex: 2, before: '价格预计上涨38%', after: '价格预计上涨80%' },
      { pageIndex: 3, before: '价格预计上涨38%', after: '价格预计下跌38%' },
    ],
  });
  await factCheck([plan], outline, evidence, '研究', 'zh', vi.fn());
  expect(plan.contentBlocks[1].content).toBe('价格预计上涨38%');
});

it('preserves four ordered citations when a fourth point adds a different source', () => {
  const all = [1, 2, 3, 4].map((id) => ({
    ...evidence[0],
    id,
    text: id === 4 ? '该机构设定的目标为10亿元。' : '其他机构的材料',
  }));
  const refs = sourcesFor({ evidenceIds: [3, 1, 2, 4] } as OutlineItem, all);
  expect(refs.map((e) => e.id)).toEqual([3, 1, 2, 4]);
  expect(
    auditPage(
      {
        pageType: 'content',
        title: '目标10亿元',
        contentBlocks: [],
      } as PagePlanning,
      refs,
      '',
    ).join(''),
  ).not.toContain('10亿元');
});
