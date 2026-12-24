// Scope hints are filters for numeric passages, not proof of correctness.
const nationwide = /我国|全国|中国|国内/;
const measurement =
  /(\d+(?:\.\d+)?)\s*(亿辆|万辆|辆|[亿万]?[台件套座家户册]|万亿元|亿元|万元|元|亿人次|万人次|人次|亿人|万人|人|亿千瓦|万千瓦|千瓦|亿度|万吨|吨|千克|克|%|‰|亿|万)/g;
const nationalPublisher =
  /(^|\.)(stats|nea|mct|ndrc|miit|moe|mof|mofcom|nhc)\.gov\.cn$|^(www\.)?gov\.cn$/;
export function scopedStatistics(query: string) {
  return (
    nationwide.test(query) &&
    /人口|同比|增长率|比上年|统计|占比|总量|增速/.test(query) &&
    !/(?:省|自治区|直辖市|各市|各地|分地区|分城市|城市群|各县)/.test(query)
  );
}

export function compatiblePassage(
  query: string,
  year: string | undefined,
  title: string,
  url: string,
  raw: string,
) {
  const text = raw.normalize('NFKC');
  if (!text.match(measurement)) return true;
  const years = text.match(/(?:19|20)\d{2}(?=年)/g);
  if (year && years && !years.includes(year)) return false;
  if (
    year &&
    years &&
    years.length > 1 &&
    new RegExp(year + '年\\d+月\\d+日').test(text) &&
    years.at(-1) !== year
  )
    return false;
  if (!scopedStatistics(query)) return true;
  const titleYears = title?.match(/(?:19|20)\d{2}(?=年)/g);
  if (year && !years && titleYears && !titleYears.includes(year)) return false;
  if (
    year &&
    !years &&
    !title?.includes(year) &&
    !nationalPublisher.test(new URL(url).hostname) &&
    !text.includes(year)
  )
    return false;
  const host = new URL(url).hostname;
  const localPublication =
    host.endsWith('.gov.cn') &&
    !nationalPublisher.test(host) &&
    (/\.pdf(?:\?|$)/i.test(url) ||
      /县|全市|全省|本市|本区|全区|全州/.test(title));
  if (
    !nationwide.test(text) &&
    (localPublication || /我市|全市|全省|本市|全县|我县|该县|全州/.test(text))
  )
    return false;
  return true;
}

// Reject a copied number with a different magnitude or unit. Do not treat
// rounded values, conversions or invented calculations as literal quotations.
export function unsupportedMeasures(answer: string, records: string[]) {
  const values = (text: string) =>
    [...text.normalize('NFKC').matchAll(measurement)].map(
      (m) => Number(m[1]) + m[2],
    );
  const allowed = new Set(records.flatMap(values));
  return values(answer).filter((v) => !allowed.has(v));
}

// Only compute when one publication supplies both totals with the same
// explicit reporting year. Do not infer a denominator from unrelated pages.
export function perVisitEstimate(
  query: string,
  rows: { source: number; text: string }[],
) {
  if (!/每人次|人均每次|次均/.test(query) || !/(?:出游|旅游)/.test(query))
    return;
  const years = new Set(query.match(/(?:19|20)\d{2}/g));
  if (years.size !== 1) return;
  const [year] = years;
  for (const source of new Set(rows.map((row) => row.source))) {
    const records = rows
      .filter((r) => r.source === source)
      .map((r) => r.text.normalize('NFKC').replace(/\s/g, ''))
      .filter(
        (t) =>
          t.includes(year + '年') &&
          !/季度|上半年|下半年|假期|城镇居民|农村居民/.test(t),
      );
    const extract = (pattern: RegExp) =>
      records
        .map((t) => t.match(pattern))
        .find((m) => m && m[0].startsWith(year + '年'));
    const visits = extract(
      /\d{4}年,?国内(?:游客)?出游人次(?:为|达)?([\d.]+)亿(?:人次)?[,，][^。;；]{0,40}?同比增长([\d.]+)%/,
    );
    const cost = extract(
      /\d{4}年,?国内(?:游客)?出游总花费(?:为|达)?([\d.]+)万亿元[^。;；]{0,40}?同比增长([\d.]+)%/,
    );
    if (!visits || !cost) continue;
    const average = (Number(cost[1]) * 10000) / Number(visits[1]);
    const growth =
      ((100 + Number(cost[2])) / (100 + Number(visits[2])) - 1) * 100;
    if (!Number.isFinite(average) || !Number.isFinite(growth) || average <= 0)
      continue;
    return {
      source,
      records: [visits[0], cost[0]],
      explanation: [
        '次均花费等于总花费除以出游人次。同一个人多次出游会重复计次，因此次均花费不能当作每位游客一年的预算。',
        '将上年次均花费设为基准，先消去人次增长的影响。两个增速相减得到的是 ' +
          (Number(cost[2]) - Number(visits[2])).toFixed(2) +
          ' 个百分点，再除以人次的增长倍数 ' +
          (1 + Number(visits[2]) / 100).toFixed(4) +
          '，才得到次均花费的变化率。按公布值反推，上年每人次约花费 ' +
          (average / (1 + growth / 100)).toFixed(2) +
          ' 元。',
        '平均值会随出游结构改变。要判断同类行程的消费水平是否变化，还需按行程天数和目的地分别比较两年的次均花费。',
      ],
      text:
        '按公布的约数估算，' +
        cost[1] +
        ' 万亿元 ÷ ' +
        visits[1] +
        ' 亿人次 ≈ ' +
        average.toFixed(2) +
        ' 元/人次。同比变化为 (1 + ' +
        cost[2] +
        '%) ÷ (1 + ' +
        visits[2] +
        '%) − 1 ≈ ' +
        growth.toFixed(2) +
        '%。',
    };
  }
}

// Keep paired quantities, growth rates and denominators in their original
// sentence. Rewriting even a supported number can change its meaning.
export const stockMetric = /保有量|库存量|存量|余额|装机容量/;
export const flowMetric =
  /销量|产量|销售额|新增|注册量|发放量|成交量|进口额|出口额/;
function metricLabels(question: string) {
  const labels = [
    ...new Set(
      question.match(
        /保有量|存量|库存量|产量|销量|销售额|产值|营收|营业收入|净利润|进口额|出口额|发电量|用电量|装机容量|客运量|货运量|人口|人次|总收入|增加值/g,
      ),
    ),
  ];

  return labels;
}
export function metricSubject(question: string) {
  const label = metricLabels(question)[0];
  if (!label) return '';
  const subject = question
    .split(label)[0]
    .split(/[，,？?：:]|(?:公布|发布|披露|统计)的/)
    .at(-1)!
    .replace(
      /^(?:请问|请列出|请比较|截至|在|我国|全国|中国|国内|全年|年度|\d{4}年(?:末|底)?|\s)+/g,
      '',
    )
    .replace(/的$/, '');
  return /^[\p{Script=Han}]{2,18}$/u.test(subject) &&
    !/为什么|为何|多少|公布|分别|哪些|如何|根据|统计/.test(subject)
    ? subject
    : '';
}
export function metricSentence<T extends { text: string; score: number }>(
  question: string,
  rows: T[],
  year?: string,
) {
  const labels = metricLabels(question);
  const subject = metricSubject(question);
  if (!labels.length) return;
  const denominator = question.match(
    /占([^？?，。]{2,25}?)的?(?:比例|比重|份额)/,
  )?.[1];
  const ratio = /占比|占.{1,25}比例|份额|比重/.test(question);
  const growth = /同比|增速|增长率/.test(question);
  const restrictions = [
    '国内销量',
    '国内销售',
    '出口销量',
    '海外',
    '境内',
    '零售',
    '批发',
    '上半年',
    '下半年',
    '季度',
    '单月',
    '其中仅',
  ];
  const pairs = labels.length > 1 && growth && /分别/.test(question);
  return rows
    .flatMap((row) => {
      const t = row.text.normalize('NFKC').replace(/\s/g, '');
      const expanded = t
        .replace(/产销/g, '产量销量')
        .replace(/进出口额/g, '进口额出口额');
      if (subject) {
        const matchesSubject = expanded
          .split(/[;。]/)
          .some(
            (clause) =>
              clause.includes(subject + labels[0]) ||
              clause.includes(subject + '的' + labels[0]),
          );
        if (!matchesSubject) return [];
      }
      if (
        !labels.every((l) => expanded.includes(l)) ||
        !t.match(measurement) ||
        restrictions.some((r) => t.includes(r) && !question.includes(r))
      )
        return [];
      if (year && !/月|季度|半年/.test(question)) {
        if (/(?:19|20)\d{2}年/.test(t) && !t.includes(year + '年')) return [];
        const annual = t.replace(/1(?:月)?[-至—~]12月/g, '全年');
        if (stockMetric.test(question)) {
          if (
            !annual.includes(year + '年底') &&
            !annual.includes(year + '年末') &&
            !annual.includes(year + '年12月')
          )
            return [];
        } else {
          if (!annual.includes(year + '年') && !/全年|年度/.test(annual))
            return [];
          if (/\d月|前[一二三四五六七八九十0-9]+个月/.test(annual)) return [];
        }
      }
      if (ratio && stockMetric.test(question)) {
        const label = question.match(stockMetric)![0];
        const tail = t.split((subject || '') + label)[1];
        if (
          !tail ||
          !/(?:占|比重|份额)[^。;]{0,32}\d(?:\.\d+)?%/.test(tail.split(';')[0])
        )
          return [];
      }
      if (denominator) {
        const clause = t
          .split(/[。;，,]/)
          .find(
            (part) =>
              part.includes(denominator) &&
              (!subject || part.includes(subject)) &&
              /(?:占|达到|为).*?\d(?:\.\d+)?%/.test(part),
          );
        if (!clause) return [];
        const numerator = question
          .split('占')[0]
          .replace(/^(?:\d{4}年)?(?:中国|全国|我国)?/, '');
        if (numerator.length >= 4 && !expanded.includes(numerator)) return [];
      }
      if (ratio && !/(?:占|达到|为|比重|份额)[^。;]{0,35}\d(?:\.\d+)?%/.test(t))
        return [];
      if (growth && !/同比|比上年|比去年/.test(t)) return [];
      if (
        pairs &&
        (
          t
            .slice(t.search(/同比|比上年|比去年/))
            .split(/[;。]/)[0]
            .match(/\d+(?:\.\d+)?%/g) ?? []
        ).length < 2
      )
        return [];
      const shared = [
        ...new Set(Array.from(question, (_, i) => question.slice(i, i + 2))),
      ].filter((x) => x.length === 2 && t.includes(x)).length;
      return [
        {
          row,
          weight:
            shared +
            (year && t.includes(year + '年') ? 5 : 0) +
            (pairs && t.includes('分别') ? 4 : 0) +
            Math.min(row.score, 3) -
            t.length / 100,
        },
      ];
    })
    .sort((a, b) => b.weight - a.weight)[0]?.row;
}

// Project only unambiguous parallel lists. Preserve the subject, time prefix,
// direction, units and any trailing clause. All other text stays verbatim.
export function pairedMeasures(line: string) {
  const m = line.match(
    /^([^。；;\n]*?)(产销(?:量)?|进出口额|(?:产量|销量|营业收入|净利润|营收|进口额|出口额|发电量|用电量)[、和与及](?:产量|销量|营业收入|净利润|营收|进口额|出口额|发电量|用电量))分别(?:完成|为|达到|达)?(\d+(?:\.\d+)?)([亿万]?[台件套家辆吨]|[万亿]*元|[万亿]?千瓦时)[和、与及](\d+(?:\.\d+)?)\4[，,]同比分别(增长|下降|减少|增加)(\d+(?:\.\d+)?[%％])[和、与及](\d+(?:\.\d+)?[%％])([；;。，,].*)$/u,
  );
  if (!m || !m[1] || /[、和与及]$/.test(m[1])) return;
  const labels = m[2].startsWith('产销')
    ? ['产量', '销量']
    : m[2] === '进出口额'
      ? ['进口额', '出口额']
      : m[2].split(/[、和与及]/);
  if (labels[0] === labels[1]) return;
  return {
    subject: m[1],
    rows: labels.map((label, i) => ({
      label,
      value: m[i ? 5 : 3] + m[4],
      change: m[6] + m[i ? 8 : 7],
    })),
    tail: m[9].slice(1),
  };
}
