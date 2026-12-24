import { readResearch } from '../apps/web/src/lib/agents/search/rwkvStream.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const scenarios = [
  [
    '新能源汽车产销与保有量',
    '2024年中国新能源汽车产量、销量及同比增速分别是多少？新能源汽车新车销量占汽车新车总销量的比例是多少？为什么这个比例与公安部公布的新能源汽车保有量占比相差很大？请区分统计口径并列出来源。',
  ],
  [
    '国内旅游消费与次均花费',
    '2024年中国国内出游人次及同比增速是多少？2024年国内游客出游总花费及同比增长多少？每人次花费约多少元，同比变化如何，为什么不能直接相减两个增速？',
  ],
  [
    '嫦娥六号的月背采样与中继通信',
    '嫦娥六号为什么要用鹊桥二号中继星？它从月球背面带回多少克样品？与嫦娥五号的采样地点有什么区别？',
  ],
  [
    'SQLite WAL 的并发与检查点',
    'SQLite WAL 模式技术研究 site:sqlite.org\n1. WAL 与回滚日志在提交时分别如何写入数据？\n2. 读者、写者并发时有哪些限制？\n3. 检查点的触发条件是什么？\n4. 长时间读事务为什么可能导致 WAL 文件持续增长？\n5. WAL 在网络文件系统上使用有什么限制？',
  ],
  [
    '海绵城市与暴雨内涝',
    '雨水花园和透水铺装怎样削减径流峰值？为什么海绵城市无法完全防止极端暴雨内涝？老城区改造怎样统筹源头减排、管网排水和超标雨水排放？',
  ],
  [
    '风光发电与电力系统调节',
    '风电和光伏发电为什么会出现消纳困难？储能怎样通过削峰填谷改善新能源消纳，为什么储能时长会影响效果？跨省区输电和需求响应分别能解决什么问题？',
  ],
  [
    'PostgreSQL 索引与查询性能',
    'PostgreSQL 覆盖索引 site:postgresql.org\n1. 从索引返回数据有哪些前提？\n2. 可见性映射位（visibility map bit）怎样减少堆访问？\n3. 附加列（payload columns）过宽有什么代价，如何取舍？',
  ],
];
const endpoint = 'http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/';
const dir = process.env.RESEARCH_OUTPUT || 'output/research-tests';
await mkdir(dir, { recursive: true });
async function run(n) {
  const [name, query] = scenarios[n];
  const started = Date.now(),
    progress = [];
  const res = await fetch(endpoint + 'search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query,
      stream: true,
      deepResearch: true,
      sources: ['web'],
      chatModel: { providerId: 'rwkv', key: 'rwkv7-g1n-13.3b' },
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(
      '研究请求失败 HTTP ' +
        res.status +
        (body.message === '未配置 RWKV_API_KEY'
          ? '，请配置 RWKV_API_KEY'
          : ''),
    );
  }
  const data = await readResearch(res, (event) => {
    progress.push(event);
    if (
      event.state === 'running' &&
      event.stage !== 'read' &&
      event.stage !== 'search'
    )
      console.log(name, event.title);
  });
  const duration = Math.round((Date.now() - started) / 1000);
  assert.equal(data.quick, false);
  const sources = data.sources.map(({ metadata: m }) => ({
    title: m.title || '',
    url: m.url,
  }));
  const { summary, research } = data;
  assert.equal(research.length, n === 3 ? 5 : 3, '分问数量不符');
  const ids = new Set();
  for (const item of research)
    for (const e of item.evidence) {
      const source = data.sources[e.source - 1];
      assert.equal(source.metadata.evidenceType, 'excerpt');
      assert.ok(source.content.includes(e.text));
      ids.add(e.source);
    }
  const stats = {
    name,
    duration,
    chapters: research.length,
    characters: research.reduce((s, r) => s + r.answer.length, 0),
    pages: sources.length,
    citations: ids.size,
    queries: progress.filter((e) => e.title === '检索关键词').length,
  };
  console.log(stats);
  const base = dir + '/' + name;
  await writeFile(
    base + '.json',
    JSON.stringify(
      { stats, query, summary, research, sources, batches: data.batches },
      null,
      2,
    ),
  );
  await writeFile(base + '.md', '# ' + query + '\n\n' + data.reportMarkdown);
  const pdf = await fetch(endpoint + 'rwkv-pdf', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      asked: query,
      quick: false,
      summary,
      research,
      sources,
    }),
  });
  assert.equal(pdf.status, 200);
  const bytes = Buffer.from(await pdf.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  await writeFile(base + '.pdf', bytes);
}
for (const n of process.argv.length > 2
  ? process.argv.slice(2).map(Number)
  : scenarios.keys()) {
  try {
    await run(n);
  } catch (e) {
    console.error(n, e);
    process.exitCode = 1;
  }
}
