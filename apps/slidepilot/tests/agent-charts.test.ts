import { it, expect, vi } from 'vitest';
import {
  readSeries,
  selectCharts,
  renderChart,
} from '../src/renderer/charts.js';
import { editCopy } from '../src/agent/editor.js';
import { chatJSON } from '../src/llm/client.js';
import { rwkvComplete } from '../src/llm/rwkv.js';
vi.mock('../src/llm/client.js', () => ({ chatJSON: vi.fn() }));
vi.mock('../src/llm/rwkv.js', () => ({
  rwkvComplete: vi.fn(),
  parseRwkvJson: JSON.parse,
}));
it('retains supplied values and rejects mixed units or duplicate labels', () => {
  expect(readSeries('Q1:32%，Q2:51％')?.values).toEqual([32, 51]);
  for (const bad of ['A:12%,B:2元', 'A:3,A:4', '无数据'])
    expect(readSeries(bad)).toBeUndefined();
});
const plans = [1, 2, 3].map((pageIndex) => ({
  pageIndex,
  pageType: pageIndex === 1 ? 'cover' : 'content',
  speakerNotes: 'x'.repeat(100),
  contentBlocks: [
    { type: 'card', content: [{ title: 'A&B' }, { title: 'C' }] },
  ],
}));
const outline = { items: plans.map(() => ({ purpose: 'test' })) };
it('uses a diagram without data and calculates percentage points for simulated rates', () => {
  const select = (brief: string) =>
    selectCharts(
      plans as never,
      outline as never,
      brief,
      { colorScheme: 'light' } as never,
      'zh',
    ).get(2)!;
  expect(select('测试').values).toBeUndefined();
  expect(select('不要图表')).toBeUndefined();
  const chart = select('模拟。Q1:32%,Q2:51%');
  expect(chart.caption).toContain('+19 个百分点');
  for (const kind of ['map', 'flow', 'line', 'bar'] as const) {
    const svg = Buffer.from(
      renderChart({
        ...(kind === 'map' || kind === 'flow' ? select('测试') : chart),
        kind,
      }).split(',')[1],
      'base64',
    ).toString();
    expect(svg).toContain('<svg');
    expect(svg).not.toContain('NaN');
  }
});
it('sends only the delegated page to RWKV for verification', async () => {
  const draft = structuredClone(plans);
  const point = { title: '条件', desc: '检查凭证' };
  vi.mocked(chatJSON).mockResolvedValue({
    pages: plans.map(({ pageIndex }) => ({
      pageIndex,
      title: '复核',
      lead: '核实订单',
      delegate: pageIndex === 2 ? '补充反例' : '',
      points: [point, point],
    })),
  });
  vi.mocked(rwkvComplete).mockResolvedValue([
    {
      ok: true,
      text: JSON.stringify({
        example:
          '假设用户提交的订单与图片不一致，转入人工核实订单与照片的对应关系，再决定是否退款。',
        check: '检查转交记录中是否保留了判断依据。',
      }),
    },
  ] as never);
  await editCopy(
    draft as never,
    structuredClone(outline) as never,
    '退款',
    'zh',
    vi.fn(),
  );
  expect(vi.mocked(rwkvComplete).mock.calls[0][0]).toHaveLength(1);
  expect(draft[1].speakerNotes).toContain('转交记录');
  expect(draft[2].speakerNotes).toBe(plans[2].speakerNotes);
});

import { suppliedNumbersOnly } from '../src/agent/specialists.js';
it('rejects invented thresholds in supplements', () => {
  expect(suppliedNumbersOnly('Q1:32%', 'Q1为32％')).toBe(true);
  expect(suppliedNumbersOnly('Q1:32%', '误退率超过0.5%就暂停')).toBe(false);
  expect(suppliedNumbersOnly('Q1:32%', '抽检32个')).toBe(false);
});
import { forecastSeries } from '../src/renderer/charts.js';
it('charts only explicitly paired forecasts with their stated direction and reference', () => {
  expect(
    forecastSeries(
      '预计，2027年甲、乙和丙平均售价(ASP)分别上涨38%、96%和24%；',
      4,
    ),
  ).toMatchObject({
    labels: ['甲', '乙', '丙'],
    values: [38, 96, 24],
    caption: expect.stringContaining('变动预测'),
  });
  expect(
    forecastSeries('预期2028年甲及乙平均售价分别温和下跌10%及20%。', 3)?.values,
  ).toEqual([-10, -20]);
  expect(
    forecastSeries('预计2028年甲及乙价格分别上涨10%、15%和17%。', 3),
  ).toBeUndefined();
  expect(
    forecastSeries('预计2028年甲及乙价格分别上涨10%和20%至30%。', 3),
  ).toBeUndefined();
});

import { challengeNotes, challengePrompt } from '../src/agent/specialists.js';
it('routes independent evidence checks and rejects unsupported thresholds', () => {
  const material = '验收以可追溯的记录为准';
  const raw = {
    example:
      '假设同一客户在两个渠道提交冲突的凭证，核对订单状态和原始照片，再决定是否交给人工。',
    check: '查验客户工单是否保留转交原因和核实结果',
  };
  expect(challengeNotes(JSON.stringify(raw), material)).toContain('核实结果');
  expect(
    challengeNotes(
      JSON.stringify({ ...raw, check: raw.check + '，成功率99%' }),
      material,
    ),
  ).toBe('');
  expect(
    challengePrompt({ specialist: 'metrics' } as never, 'zh', material),
  ).toContain('分母');
});
it('places multiple series and diagrams across the deck, preserving requested types', () => {
  const ps = Array.from({ length: 6 }, (_, i) => ({
    ...plans[1],
    pageIndex: i + 1,
    title: '分析',
  }));
  const select = (text: string) =>
    selectCharts(
      ps as never,
      { items: ps.map(() => ({ purpose: '摘要' })) } as never,
      text,
      { colorScheme: 'dark' } as never,
      'zh',
    );
  const charts = select(
    '第2页折线图。营收：Q1:21万元，Q2:34万元。第4页环形图。渠道占比：直营:45%，分销:55%。',
  );
  expect(charts.size).toBe(4);
  expect(charts.get(2)?.kind).toBe('line');
  expect(charts.get(4)?.kind).toBe('donut');
  const svg = Buffer.from(
    renderChart(charts.get(4)!).split(',')[1],
    'base64',
  ).toString();
  expect(svg).toContain('45%');
  expect(select('渠道占比：直营:20%，分销:55%。').get(2)?.kind).toBe('bar');
  expect(select('增长率：甲:35%，乙:65%。').get(2)?.kind).toBe('bar');
});

import { historicalSeries } from '../src/renderer/charts.js';
it('recognizes a sourced time series without mixing metrics, units or years', () => {
  expect(
    historicalSeries(
      '2022年营收为12亿元，2023年营收为16亿元，2024年营收为23亿元。',
    )?.values,
  ).toEqual([12, 16, 23]);
  expect(
    historicalSeries('2022年营收为12亿元，2023年利润为16亿元。'),
  ).toBeUndefined();
  expect(
    historicalSeries('2022年营收为12亿元，2023年营收为16万元。'),
  ).toBeUndefined();
  expect(
    historicalSeries('2022年营收为12亿元，2022年营收为16亿元。'),
  ).toBeUndefined();
  expect(
    forecastSeries('预计，市场见顶，2028年甲和乙价格分别下跌23%和10%。')
      ?.caption,
  ).toBe('2028 年价格变动预测');
});
it('combines aligned data with distinct labels when explicitly comparing', () => {
  const chart = selectCharts(
    plans as never,
    outline as never,
    '同图对比。甲：Q1:21万元，Q2:30万元。乙：Q1:23万元，Q2:41万元。',
    { colorScheme: 'dark' } as never,
    'zh',
  ).get(2)!;
  expect(chart.series?.map((s) => s.values)).toEqual([
    [21, 30],
    [23, 41],
  ]);
  expect(
    Buffer.from(renderChart(chart).split(',')[1], 'base64').toString(),
  ).toContain('41万元');
});
import { coverageBounds } from '../src/renderer/charts.js';
it('preserves lower bounds rather than reporting exact coverage', () => {
  const b = coverageBounds('LTA覆盖的DRAM出货量已超过50%，NAND超过40%。');
  expect(b).toMatchObject({
    lowerBound: true,
    values: [50, 40],
    labels: ['DRAM', 'NAND'],
  });
  expect(
    coverageBounds('LTA覆盖的DRAM出货量已超过50%，NAND不足40%。'),
  ).toBeUndefined();
});
it('keeps explicit page requests attached to each group even with repeated time axes', () => {
  const ps = Array.from({ length: 5 }, (_, i) => ({
    ...plans[1],
    pageIndex: i + 1,
  }));
  const charts = selectCharts(
    ps as never,
    { items: ps.map(() => ({ purpose: '比较' })) } as never,
    '同图。第2页折线图。甲：Q1:21万元，Q2:30万元。乙：Q1:23万元，Q2:41万元。第4页柱状图。成本：Q1:4万元，Q2:6万元。',
    { colorScheme: 'dark' } as never,
    'zh',
  );
  expect(charts.get(2)?.series).toHaveLength(2);
  expect(charts.get(4)?.values).toEqual([4, 6]);
});

import { readCharts } from '../src/agent/chart-reader.js';
import type { Chart } from '../src/renderer/charts.js';

const comparison: Chart = {
  kind: 'bar',
  caption: '2027 年预测',
  labels: ['Q1', 'Q2'],
  unit: '%',
  series: [
    { name: '东', values: [15, 20] },
    { name: '西', values: [7, 8] },
  ],
  ink: '',
  accent: '',
  background: '',
};
it('batches numeric charts and only appends grounded, comparable pairs', async () => {
  const question = '2027年Q1和Q2采用相同的归属日期吗？';
  const choices = [
    { a: 1, b: 2, question },
    { a: 1, b: 4, question },
    { a: 1, b: 1, question },
    { a: 1, b: 7, question },
    { a: 1, b: 2, question: 'Q3是否改变了订单归属口径？' },
    { a: 1, b: 2, question: '是否有９０%的用户来自新渠道？' },
    { a: 1, b: 2, question: '同比上升是否源于渠道变化？' },
    { a: 1, b: 3, question: '不同区域的统计时间是否一致？' },
  ];
  vi.mocked(rwkvComplete).mockResolvedValueOnce(
    choices.map((c) => ({
      ok: true,
      text: JSON.stringify(c),
      finishReason: null,
    })),
  );
  const pages = choices.map((_, i) => ({
    pageIndex: i + 1,
    title: '预测',
    speakerNotes: '原稿',
  }));
  const charts = new Map(pages.map((p) => [p.pageIndex, comparison]));
  const progress = vi.fn();
  await readCharts(pages as never, charts, 'zh', progress);
  expect(vi.mocked(rwkvComplete).mock.lastCall![0]).toHaveLength(8);
  expect(pages[0].speakerNotes).toContain('东 · Q1 15% / 东 · Q2 20%');
  expect(pages[7].speakerNotes).toContain('东 · Q1 15% / 西 · Q1 7%');
  expect(pages.slice(1, 7).every((p) => p.speakerNotes === '原稿')).toBe(true);
  expect(progress.mock.lastCall![3].message).toContain('2/8');
});
it('skips diagrams and preserves notes on timeout', async () => {
  const pages = [{ pageIndex: 1, speakerNotes: '原稿' }];
  const progress = vi.fn();
  await readCharts(
    pages as never,
    new Map([[1, { ...comparison, kind: 'flow' }]]),
    'zh',
    progress,
  );
  expect(progress).not.toHaveBeenCalled();
  vi.mocked(rwkvComplete).mockRejectedValueOnce(new Error('timeout'));
  await readCharts(pages as never, new Map([[1, comparison]]), 'zh', progress);
  expect(pages[0].speakerNotes).toBe('原稿');
  expect(progress.mock.lastCall![3].message).toContain('0/1');
});

it('computes point gaps from chart values without subtracting lower bounds', async () => {
  const charts = new Map(
    [
      [-3.2, 1.1],
      [40, 50],
      [80, 74],
    ].map((values, i) => [
      i + 1,
      {
        ...comparison,
        series: undefined,
        values,
        lowerBound: i === 1,
        unit: i === 2 ? '元' : '%',
      },
    ]),
  );
  const pages = Array.from(charts.keys(), (pageIndex) => ({
    pageIndex,
    speakerNotes: '',
  }));
  vi.mocked(rwkvComplete).mockResolvedValueOnce(
    pages.map(() => ({
      ok: true,
      text: JSON.stringify({
        a: 2,
        b: 1,
        question: '核算时是否采用相同的结算周期？',
      }),
      finishReason: null,
    })),
  );
  await readCharts(pages as never, charts, 'zh-CN', vi.fn());
  expect(pages[0].speakerNotes).toContain('相差 4.3 个百分点');
  expect(pages[1].speakerNotes).toContain('无法据此判断实际差距');
  expect(pages[1].speakerNotes).not.toContain('相差');
  expect(pages[2].speakerNotes).toContain('相差 6元');
});

import { annualForecast } from '../src/renderer/charts.js';
it('pairs each forecast with its stated year and rejects ambiguous lists', () => {
  expect(
    annualForecast('2026年、2027年和2028年的供需缺口预测分别为5%、5%和4%。'),
  ).toEqual({
    labels: ['2026年', '2027年', '2028年'],
    values: [5, 5, 4],
    caption: '供需缺口预测',
    unit: '%',
  });
  for (const invalid of [
    '2026年和2026年增速预测分别为5%和4%',
    '2026年和2027年增速预测分别为5%和4%至6%',
    '2026年和2027年增速预测分别为5%、4%和6%',
    '2026年和2027年增速分别为5%和4%',
  ])
    expect(annualForecast(invalid)).toBeUndefined();
});

import { scenarioPrices } from '../src/renderer/charts.js';
it('checks price scenarios against a common baseline and unit', () => {
  const text =
    '2027年传统DRAM价格基准为每GB约16美元，2028年悲观情景为4美元/GB，下跌75%；基准情景为8美元/GB，下跌50%；乐观情景为12美元/GB，下跌25%。';
  expect(scenarioPrices(text)).toMatchObject({
    values: [4, 8, 12],
    unit: '美元/GB',
  });
  expect(scenarioPrices(text.replace('8美元', '8元'))).toBeUndefined();
  expect(scenarioPrices(text.replace('50%', '55%'))).toBeUndefined();
});

import { compactDraft } from '../src/agent/specialists.js';
it('checks compact rewrites for repeated placeholders and ungrounded numbers', () => {
  const draft = {
    lead: '华北退款需要按渠道排查',
    points: [
      { title: '排查退款', desc: '按渠道复核各类退款原因' },
      { title: '核验成本', desc: '复核投放费用和新客人数' },
    ],
    notes:
      '先复核退款订单与销售渠道的对应关系，再由财务人员按相同统计周期核对投放费用。',
  };
  const parse = () => compactDraft(JSON.stringify(draft), false, '华北退款');
  expect(JSON.parse(parse()!).contentBlocks[1].content).toHaveLength(2);
  draft.notes += '目标为95%。';
  expect(parse()).toBeUndefined();
  draft.notes = draft.notes.split('目标')[0];
  draft.points[1].title = '排查退款';
  expect(parse()).toBeUndefined();
});

it('recognizes an ASP forecast with a future marker', () => {
  expect(
    forecastSeries(
      '报告预计，2027年传统DRAM、HBM和NAND平均售价(ASP)将分别上涨38%、96%和24%。',
    )?.values,
  ).toEqual([38, 96, 24]);
});
