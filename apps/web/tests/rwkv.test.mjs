import { test } from 'node:test';
import assert from 'node:assert/strict';

import { rankEvidence, rwkvBatch } from '../src/lib/agents/search/rwkv.ts';

const records = (texts) =>
  texts.map((text, i) => ({
    index: i + 1,
    passages: [{ passageIndex: 1, text }],
  }));

test('batch uses choice indices, ignores invalid nominations and preserves section numbers', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    assert.equal(JSON.parse(opts.body).prompt.length, 3);
    return Response.json({
      choices: [
        { index: 2, text: '2', finish_reason: 'stop' },
        { index: 0, text: '99', finish_reason: 'stop' },
        { index: 1, text: '1', finish_reason: 'length' },
      ],
    });
  });
  assert.deepEqual(
    await rankEvidence(
      ['title', 'a', 'b', 'c'],
      [2, 3, 4],
      records(['first', 'second']),
      'test',
    ),
    [{ sectionIndex: 4, sourceIndex: 2, passageIndex: 1 }],
  );
});

test('batched replies keep positions across requests and missing choices', async (t) => {
  const sizes = [];
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const { prompt } = JSON.parse(opts.body);
    sizes.push(prompt.length);
    return Response.json({
      choices: prompt
        .map((text, index) => ({ text, index, finish_reason: 'stop' }))
        .filter((c) => c.text !== 'b')
        .reverse(),
    });
  });
  assert.deepEqual(await rwkvBatch(['a', 'b', 'c', 'd', 'e'], 'test', 12), [
    'a',
    '',
    'c',
    'd',
    'e',
  ]);
  assert.deepEqual(sizes, [4, 1]);
});

test('ambiguous or out-of-range batch indices fail closed', async (t) => {
  let choices;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ choices }));
  for (const indices of [[0, 0], [1], [-1], [0.5]]) {
    choices = indices.map((index) => ({
      index,
      text: 'bad',
      finish_reason: 'stop',
    }));
    await assert.rejects(
      rwkvBatch(['x'], 'test', 12),
      /Invalid RWKV batch index/,
    );
  }
});

async function loadResearchWithSources() {
  const { registerHooks } = await import('node:module');
  const stub = `export async function executeSearch(){
    return [
      {content:"The moon rotates once per orbit around Earth.",metadata:{title:"Moon",url:"https://example.org/moon",evidenceType:"excerpt"}},
      {content:"The moon unreliable transcription should not appear.",metadata:{title:"Scan",url:"https://example.org/scan",evidenceType:"excerpt",method:"ocr"}}
    ];
  }`;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.endsWith('/baseSearch'))
        return next(
          'data:text/javascript,' + encodeURIComponent(stub),
          context,
        );
      if (
        context.parentURL?.endsWith('/rwkvResearch.ts') &&
        specifier.startsWith('.') &&
        !specifier.endsWith('.ts')
      )
        return next(specifier + '.ts', context);
      return next(specifier, context);
    },
  });
  const { rwkvResearch } =
    await import('../src/lib/agents/search/rwkvResearch.ts').finally(() =>
      hooks.deregister(),
    );
  return rwkvResearch;
}
test('quick search keeps readable excerpts on model outages and respects cancellation', async (t) => {
  const rwkvResearch = await loadResearchWithSources();
  const session = { emitBlock() {} };
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({}, { status: 503 }),
  );
  const result = await rwkvResearch('moon', session, 'test', true);
  assert.equal(result.summary, '');
  assert.equal(result.research[0].evidence.length, 1);
  assert.match(result.reportMarkdown, /moon rotates/);
  assert.doesNotMatch(result.reportMarkdown, /unreliable/);
  await assert.rejects(
    rwkvResearch('moon', session, 'test', true, AbortSignal.abort()),
    { name: 'AbortError' },
  );
  assert.equal(fetch.mock.callCount(), 1);
});

test('national statistics reject incompatible locality, year and unit', async () => {
  const { compatiblePassage, unsupportedMeasures } =
    await import('../src/lib/agents/search/rwkvScope.ts');
  const query = '2024年我国人口同比变化';
  const local = 'https://www.example.gov.cn/report.pdf';
  assert.equal(
    compatiblePassage(
      query,
      '2024',
      '2024年某县统计公报',
      local,
      '全年出生人口 565 人。',
    ),
    false,
  );
  assert.equal(
    compatiblePassage(
      query,
      '2024',
      '2024年某县统计公报',
      local,
      '全国出生人口954万人。',
    ),
    true,
  );
  assert.equal(
    compatiblePassage(
      query,
      '2024',
      '统计公报',
      local,
      '2023年全国人口减少208万人。',
    ),
    false,
  );
  assert.deepEqual(
    unsupportedMeasures('出生565万人，增速18%。', ['出生565人，增速18.0％。']),
    ['565万人'],
  );
  assert.deepEqual(unsupportedMeasures('出游5.615亿', ['出游56.15亿']), [
    '5.615亿',
  ]);
});

test('per-visit calculation requires matching source, year and annual scope', async () => {
  const { perVisitEstimate } =
    await import('../src/lib/agents/search/rwkvScope.ts');
  const query = '2023年国内出游每人次花费';
  const visits = { source: 1, text: '2023年，国内出游人次50亿，同比增长10%。' };
  const amount = {
    source: 1,
    text: '2023年，国内游客出游总花费5万亿元，同比增长21%。',
  };
  const result = perVisitEstimate(query, [visits, amount]);
  assert.match(result.text, /1000\.00 元\/人次/);
  assert.match(result.text, /10\.00%/);
  assert.match(result.explanation.join(''), /909\.09 元/);
  assert.equal(
    perVisitEstimate(query, [visits, { ...amount, source: 2 }]),
    undefined,
  );
  assert.equal(
    perVisitEstimate(query.replace('2023', '2024'), [visits, amount]),
    undefined,
  );
  assert.equal(
    perVisitEstimate(query, [
      visits,
      { ...amount, text: '一季度' + amount.text },
    ]),
    undefined,
  );
});

test('an undated statistic cannot inherit the requested year from a different annual release', async () => {
  const { compatiblePassage } =
    await import('../src/lib/agents/search/rwkvScope.ts');
  const check = (title) =>
    compatiblePassage(
      '2024年全国统计数据',
      '2024',
      title,
      'https://www.nea.gov.cn/report',
      '风电装机容量7.1亿千瓦，同比增长20%。',
    );
  assert.equal(check('2026年全国电力统计数据'), false);
  assert.equal(check('2024年全国电力统计数据'), true);
});

import { researchPlan } from '../src/lib/agents/search/rwkvPlan.ts';
import {
  metricSentence,
  unsupportedMeasures,
} from '../src/lib/agents/search/rwkvScope.ts';

test('malformed plan preserves multiple questions and scoped deep search', () => {
  const plan = researchPlan(
    '全国发电量是多少？用电量是多少？请列来源。',
    '',
    undefined,
  );
  assert.deepEqual(
    plan.tasks.map((t) => t.question),
    ['全国发电量是多少？', '用电量是多少？'],
  );
  const fallback = researchPlan('如何核对报表？', '无效', 'example.org');
  assert.equal(new Set(fallback.tasks.map((t) => t.search)).size, 3);
  assert.ok(
    fallback.tasks.every((t) => t.search.endsWith(' site:example.org')),
  );
});
test('paired financial indicators retain order and reject partial periods', () => {
  const question = '全国营业收入和净利润同比增速分别是多少？';
  const full = {
    text: '全年营业收入和净利润分别为80亿元和9亿元，同比分别增长4%和2%。',
    score: 1,
  };
  const partial = { text: '上半年' + full.text, score: 100 };
  assert.equal(metricSentence(question, [partial, full]), full);
  assert.equal(metricSentence(question, [partial]), undefined);
  assert.deepEqual(unsupportedMeasures('售出12万台', ['售出12万件']), [
    '12万台',
  ]);
});

test('share requires requested denominator and accepts equivalent ratio wording', () => {
  const question = '风电发电量占全国总发电量的比例是多少？';
  const right = { text: '全年风电发电量达到全国总发电量的12%。', score: 1 };
  const wrong = { text: '风电发电量占可再生能源发电量的32%。', score: 90 };
  assert.equal(metricSentence(question, [wrong, right]), right);
  assert.equal(metricSentence(question, [wrong]), undefined);
});

test('annual figures need period context even in a report published in the requested year', () => {
  const q = '全国发电量和用电量同比增速分别是多少？';
  const row = { text: '其中，发电量和用电量同比增速分别为3%和5%。', score: 2 };
  for (const prefix of ['其中，', '2022年12月，', '1－9月，'])
    assert.equal(
      metricSentence(q, [{ ...row, text: prefix + row.text }], '2022'),
      undefined,
    );
  assert.ok(
    metricSentence(q, [{ ...row, text: '1－12月，' + row.text }], '2022'),
  );
});

import { pairedMeasures } from '../src/lib/agents/search/rwkvScope.ts';
test('table respects original order, direction, units and qualifying clauses', () => {
  const pair = pairedMeasures(
    '全年出口额和进口额分别为23亿元和17亿元，同比分别下降3%和4%；按现价计算。',
  );
  assert.deepEqual(pair.rows, [
    { label: '出口额', value: '23亿元', change: '下降3%' },
    { label: '进口额', value: '17亿元', change: '下降4%' },
  ]);
  assert.equal(pair.tail, '按现价计算。');
  assert.equal(
    pairedMeasures('全年营收和净利润分别为3亿元和5万元，同比分别增长5%和7%。'),
    undefined,
  );
});
test('same denominator with wrong numerator must not answer a share question', () => {
  const question = '风电发电量占全国总发电量的比例是多少？';
  assert.equal(
    metricSentence(question, [
      { text: '全年水电发电量达到全国总发电量的12%。', score: 20 },
    ]),
    undefined,
  );
});
test('do not borrow paired measures from another subject on the same page', () => {
  const question = '2023年中国风电发电量和用电量同比增速分别是多少？';
  const wrong = {
    text: '2023年水电发电量和用电量同比分别增长4%和7%；风电保持稳定。',
    score: 90,
  };
  const right = {
    text: '2023年风电发电量和用电量同比分别增长5%和9%。',
    score: 1,
  };
  assert.equal(metricSentence(question, [wrong, right], '2023'), right);
  assert.equal(metricSentence(question, [wrong], '2023'), undefined);
});
test('a later ratio clause has its own subject even when a measure repeats', () => {
  const question = '家用设备销量占设备总销量的比例是多少？';
  const row = {
    text: '2023年，全国设备产销分别完成20万台和18万台；家用设备销量达到设备总销量的42%。',
    score: 1,
  };
  assert.equal(metricSentence(question, [row], '2023'), row);
});
test('attributed stock comparison needs the subject as numerator', () => {
  const question = '为何这个比例与协会公布的商用设备保有量占比不同？';
  const wrong = {
    text: '截至2023年底，某型号占商用设备保有量的43%。',
    score: 100,
  };
  const right = {
    text: '截至2023年底，全国商用设备保有量达17万台，占设备总量的14%。',
    score: 1,
  };
  assert.equal(metricSentence(question, [wrong, right], '2023'), right);
  assert.equal(metricSentence(question, [wrong], '2023'), undefined);
});

import {
  enrich,
  cleanChapter,
  pairedAnalysis,
  ratioAnalysis,
  stockAnalysis,
} from '../src/lib/agents/search/rwkvDepth.ts';
test('numbered briefs and multi-question research preserve separate chapters', () => {
  const brief =
    '研究公开财报\n' +
    Array.from(
      { length: 8 },
      (_, i) => i + 1 + '. 分析行业' + (i + 1) + '的收入和利润。',
    ).join('\n');
  const { tasks } = researchPlan(brief, '');
  assert.equal(tasks.length, 8);
  assert.ok(tasks.every((t) => t.search.includes('财报')));
  assert.equal(researchPlan('比较 2.3 与 3.5 版。', '').tasks.length, 3);
  assert.equal(
    researchPlan('在哪？哪一年？谁发明的？为什么？', '').tasks.length,
    4,
  );
});
test('evidence expansion skips syndication, unrelated ids and unsafe numerical additions', () => {
  const row = { text: '全年设备产量同比增长百分之十。', source: 1 };
  const second = {
    text: '该协会另行公布了计算方法与行业覆盖范围。',
    source: 2,
  };
  assert.deepEqual(enrich([row], [{ ...row, source: 3 }, second], '1,2,99'), [
    row,
    second,
  ]);
  assert.deepEqual(
    cleanChapter(
      '样本来源是全年调查的企业。统计对象共有32万台。\n\n样本来源是全年调查的企业。',
      ['样本来源是全年调查的企业。'],
      false,
    ),
    ['样本来源是全年调查的企业。'],
  );
});
test('derived statistics preserve direction and avoid impossible bases', () => {
  const pair = '全年设备产销分别完成20万台和18万台，同比分别下降20%和10%。';
  assert.match(pairedAnalysis(pair).join(''), /25万台/);
  assert.match(pairedAnalysis(pair).join(''), /高10个百分点/);
  assert.deepEqual(pairedAnalysis(pair.replace('20%', '100%')), []);
  const share = ratioAnalysis(
    '风电发电量占全国总发电量的比例是多少？',
    '风电发电量达到全国总发电量的15%，较2022年提高3个百分点。',
  );
  assert.match(share.join(''), /12%/);
  assert.match(share.join(''), /25%/);
  assert.match(
    stockAnalysis(
      '库存量占比为什么低？',
      '设备库存量达5万台，占设备总量的10%。',
      '设备销量占比是多少？',
    ).join(''),
    /50万台/,
  );
});
test('technical plans keep scope across more than one search batch', () => {
  const input =
    '网络存储 site:example.org\n1. 容量\n2. 延迟\n3. 带宽\n4. 可靠性\n5. 成本';
  const { tasks } = researchPlan(input, '', 'example.org');
  assert.equal(tasks.length, 5);
  assert.ok(tasks.every((t) => t.search.endsWith(' site:example.org')));
  assert.equal(tasks[4].question, '成本');
  const model = Array.from(
    { length: 6 },
    (_, i) => '分问' + i + '|term ' + i,
  ).join('\n');
  assert.equal(researchPlan('写一份技术报告', model).tasks.length, 6);
});
test('compare shares as percentage points without treating them as growth', () => {
  const note = stockAnalysis(
    '设备库存量占比为何不同？',
    '设备库存量达5万台，占设备总量的10%。',
    '家用设备销量占设备总销量的比例是多少？',
    '家用设备销量占设备总销量的32%。',
  );
  assert.match(note.join(''), /22 个百分点/);
  assert.ok(
    !stockAnalysis(
      '库存量占比为何不同？',
      '库存量达5万台，占设备总量的10%。',
      '销量占比是多少？',
      '其他数据3%。',
    )
      .join('')
      .includes('个百分点'),
  );
});

import { passageWindows } from '../src/lib/agents/search/rwkvDepth.ts';
test('technical extraction keeps causal context and exact source whitespace', () => {
  const text =
    'Readers require shared access.\nThis explains the limitation.\n\nA different section starts here.';
  const rows = passageWindows(text, true);
  assert.equal(rows.length, 2);
  assert.ok(rows[0].includes('access.\nThis'));
  assert.ok(rows.every((row) => text.includes(row)));
  assert.equal(passageWindows(text, false).length, 3);
});

test('deep research retains all five reviewed chapters across API batches and exports', async (t) => {
  const run = await loadResearchWithSources();
  const checked = '月球在绕地球运行一周期间自转一周。';
  const more = '这两个周期相同，可以据此比较它们的运动频率。';
  const rejected = '这句话没有经过复核，不应该出现在报告里。';
  const batches = [];
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const { prompt } = JSON.parse(opts.body);
    batches.push(prompt.length);
    return Response.json({
      choices: prompt.map((s, index) => ({
        index,
        finish_reason: 'stop',
        text: s.includes('逐段审核')
          ? '1,2'
          : s.includes('撰写一份')
            ? [checked, more, rejected].join('\n')
            : s.includes('执行摘要')
              ? '月球的自转周期与其公转周期相同。'
              : s.includes('摘录')
                ? '0'
                : '1',
      })),
    });
  });
  const record = await run(
    'moon orbit? moon rotation? moon periods? moon earth? moon movement?',
    { emitBlock() {} },
    'test',
  );
  assert.equal(record.quick, false);
  assert.equal(record.research.length, 5);
  assert.ok(batches.includes(4) && batches.every((n) => n <= 4));
  for (const item of record.research) {
    assert.ok(item.answer.includes(checked) && item.answer.includes(more));
    assert.ok(record.reportMarkdown.includes(item.question));
  }
  assert.ok(!record.reportMarkdown.includes(rejected));
});

import {
  topicName,
  anchorExcerpt,
  focusChapter,
} from '../src/lib/agents/search/rwkvReport.ts';
test('topic filenames and source excerpts exclude edition labels and promotions', () => {
  assert.equal(topicName('请分析国内旅游的详细版？同比多少？'), '国内旅游');
  assert.equal(
    anchorExcerpt('相关报告：广告\n出游人次56.15亿。'),
    '出游人次56.15亿。',
  );
});
test('keep local uncertainty but discard repeated gaps about answered questions', () => {
  const t = '样品来自月背。带回多少克样品，原文未提供。';
  assert.equal(
    focusChapter(t, '在哪里采样？', ['它带回多少克样品？']),
    '样品来自月背。',
  );
  assert.equal(focusChapter(t, '带回多少克样品？', []), t);
});

test('a blocked checkpoint can still be triggered', async () => {
  const { cleanChapter } =
    await import('../src/lib/agents/search/rwkvDepth.ts');
  const source = [
    'A long-running reader can prevent a checkpoint from making progress.',
  ];
  assert.deepEqual(
    cleanChapter(
      '长读事务会导致检查点无法及时触发。长读事务限制检查点继续推进。',
      source,
      false,
    ),
    ['长读事务限制检查点继续推进。'],
  );
});

import {
  comparisonFocus,
  facetRows,
  originalWindows,
} from '../src/lib/agents/search/rwkvFocus.ts';
test('comparison restores an implicit subject and selects the requested property for each entity', () => {
  const c = comparisonFocus(
    '青松厂为什么迁移？',
    '与云峰厂的生产地点有什么区别？',
  );
  assert.deepEqual(c, { subjects: ['青松厂', '云峰厂'], axis: '生产地点' });
  assert.equal(comparisonFocus('设备', '为什么增加？'), undefined);
  const rows = [
    '青松厂和云峰厂的员工数量不同。',
    '青松厂的生产地点计划迁往新城。',
    '青松厂的生产地点位于城南。',
    '云峰厂的生产地点位于城北。',
  ].map((text, i) => ({ source: i + 1, text }));
  assert.deepEqual(
    facetRows(
      rows,
      c.subjects.map((s) => s + ' ' + c.axis),
      false,
    ).map((x) => x.source),
    [3, 4],
  );
});
test('English retrieval keeps contiguous source text and separates different operations', () => {
  const body =
    'A worker waits until the entire queue is empty.\nOnly then can cleanup proceed.\n\nA publisher must acquire a temporary lease before sending records.';
  const rows = originalWindows(body).map((text) => ({ text, source: 1 }));
  const hits = facetRows(
    rows,
    [
      'worker queue empty',
      'publisher acquire lease',
      'imaginary server exception',
    ],
    true,
  );
  assert.equal(hits.length, 2);
  assert.ok(hits.every((h) => body.includes(h.text)));
  assert.match(hits[0].text, /empty\.\nOnly then/);
  assert.match(hits[1].text, /lease/);
});

test('manual retrieval keeps operational limits and definitions ahead of background', async () => {
  const { manualRows } = await import('../src/lib/agents/search/rwkvFocus.ts');
  const rows = [
    'Overview Plugin publisher and subscriber version 1.0.',
    'Only one publisher at a time can claim a channel for subscribers.',
    'A subscriber works by polling a channel for changes.',
    'The publisher and subscriber team created this channel.',
  ].map((text, i) => ({ source: i + 1, text }));
  assert.equal(
    manualRows(rows, 'publisher subscriber channel', '资源限制是什么？')[0]
      .source,
    2,
  );
  assert.equal(
    manualRows(rows, 'publisher subscriber channel', '如何操作？')[0].source,
    3,
  );
});

test('a constraint on a different component does not answer a concurrency question', async () => {
  const { manualRows } = await import('../src/lib/agents/search/rwkvFocus.ts');
  const rows = [
    'Acme Engine does not support remote connections because all hosts must share memory.',
    'A publisher and a consumer can run at the same time in Acme Engine.',
  ].map((text, i) => ({ text, source: i + 1 }));
  assert.deepEqual(
    manualRows(rows, 'Acme Engine publisher consumer', '并发有什么限制？', [
      'acme',
      'engine',
    ]).map((r) => r.source),
    [2],
  );
});

test('retry a dropped bound using only the original sentence', async () => {
  const { missingConstraint } =
    await import('../src/lib/agents/search/rwkvFocus.ts');
  const sentence = 'There can only be one leader at a time.';
  assert.equal(
    missingConstraint('Peers exchange messages. ' + sentence, '节点交换消息。'),
    sentence,
  );
  assert.equal(
    missingConstraint(sentence, '同一时间只能有一个主节点。'),
    undefined,
  );
});

test('ignore orphaned sentence tails across document section boundaries', async () => {
  const { manualRows } = await import('../src/lib/agents/search/rwkvFocus.ts');
  const rows = [
    {
      source: 1,
      text: 'without limits, causing slow reads. New section. Every queue has a reader.',
    },
  ];
  assert.deepEqual(manualRows(rows, 'reader queue slow', '为什么速度慢？'), []);
});

test('analytical rewriting rejects copied notes, invented measures and lost restrictions', async () => {
  const { analysisDraft } =
    await import('../src/lib/agents/search/rwkvAnalysis.ts');
  const prose =
    '当一项操作需要等待前一项结束时，增加并发请求只会让更多任务进入等待队列。判断瓶颈时，应先观察请求在哪个环节排队，再决定是否增加资源。若等待来自共享资源的互斥约束，单纯增加发起请求的客户端数量无法消除这一约束。';
  assert.equal(analysisDraft(prose, prose, [prose]), '');
  assert.equal(
    analysisDraft(prose, '最多只能有一个任务。', [
      'There can only be one task.',
    ]),
    '',
  );
  assert.equal(analysisDraft('速度提升88%。' + prose, '', [prose]), prose);
  assert.equal(analysisDraft('结论：' + prose, '', [prose]), prose);
});

test('technical evidence prefers an exact requested phrase in the manual over a mailing list', async () => {
  const { phraseEvidence } =
    await import('../src/lib/agents/search/rwkvAnalysis.ts');
  const rows = [
    { source: 1, text: 'A content delivery network must ...' },
    { source: 2, text: 'A content delivery network serves assets.' },
    { source: 3, text: 'Other configurations.' },
  ];
  assert.deepEqual(
    phraseEvidence(rows, '内容分发网络（content delivery network）如何工作？', [
      'https://example.org/message-id/demo',
      'https://example.org/docs/current/cdn',
      'https://example.org/other',
    ]),
    [rows[1]],
  );
});

test('summary drops unsupported absolutes and unscoped percentages', async () => {
  const { analysisDraft } =
    await import('../src/lib/agents/search/rwkvAnalysis.ts');
  const premise =
    '在生产高峰期，运输能力不足会使订单在仓库积压。安排额外运力之前，需要先确认发货延迟来自仓库拣货还是运输排队。';
  const text = premise + '所有企业必然出现积压。运输能力提高20%。';
  assert.equal(
    analysisDraft(text, '', [premise, '某次试验提高20%。'], true),
    premise,
  );
});

test('streams interleaved UTF-8 answer fragments and discards truncated final replies', async (t) => {
  const events = [
    {index:1,text:'乙'},
    {index:0,text:'中'},
    {index:0,text:'文',finish_reason:'stop'},
    {index:1,text:'',finish_reason:'length'},
  ];
  const bytes = new TextEncoder().encode(events.map(c=>'data: '+JSON.stringify({choices:[c]})+'\r\n\r\n').join('')+'data: [DONE]\n');
  t.mock.method(globalThis,'fetch',async (_,opts)=>{
    assert.equal(JSON.parse(opts.body).stream,true);
    return new Response(new ReadableStream({start(controller){
      for(let i=0;i<bytes.length;i+=2)controller.enqueue(bytes.slice(i,i+2));
      controller.close();
    }}),{headers:{'content-type':'text/event-stream'}});
  });
  const parts=[];
  const replies=await rwkvBatch(['a','b'],'test',20,5000,undefined,(i,text)=>parts.push([i,text]));
  assert.deepEqual(parts,[[1,'乙'],[0,'中'],[0,'文']]);
  assert.deepEqual(replies,['中文','']);
});
