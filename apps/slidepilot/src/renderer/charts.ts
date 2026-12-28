import * as echarts from 'echarts';
import type { Outline, PagePlanning, StyleSpec } from '../schemas.js';

export const segmentColors = [
  '#0EA5B7',
  '#8B83F6',
  '#EF9656',
  '#4BB67F',
  '#DE658D',
  '#6585CB',
  '#B19C52',
];
export interface Chart {
  kind: 'line' | 'bar' | 'map' | 'flow' | 'donut';
  labels: string[];
  values?: number[];
  lowerBound?: boolean;
  series?: { name: string; values: number[] }[];
  caption: string;
  unit: string;
  ink: string;
  accent: string;
  background: string;
}

// Numeric data must come from one explicit series in the brief, never from generated copy.
export function readSeries(brief: string) {
  for (const line of brief.split(/[。；;\n]/)) {
    const pairs = line
      .split(/[,，、]/)
      .map((part) =>
        part
          .trim()
          .match(
            /(?:^|[：:])\s*([\p{L}\d._-]{1,12})\s*[:：=]\s*(-?\d+(?:\.\d+)?)\s*([%％\p{L}]{0,6})$/u,
          ),
      );
    if (pairs.length < 2 || pairs.length > 12 || pairs.some((p) => !p))
      continue;
    const labels = pairs.map((p) => p![1]);
    const values = pairs.map((p) => Number(p![2]));
    const units = new Set(pairs.map((p) => p![3].replace('％', '%')));
    if (
      units.size !== 1 ||
      new Set(labels).size !== labels.length ||
      !values.every(Number.isFinite)
    )
      continue;
    const caption = line.split(/[：:=]/)[0].trim();
    return {
      labels,
      values,
      unit: [...units][0],
      caption: caption === labels[0] ? '' : caption.slice(-22),
    };
  }
}

// Only chart one explicit "respectively" statement. Do not combine forecasts across sources.
export function forecastSeries(text: string, _id?: number) {
  const normalized = text.normalize('NFKC');
  const m = normalized
    .replace(
      /(?:预计|预测|预期)[^。；;\n]{1,70}?,(?=20\d{2}年[^,。]{1,40}分别)/g,
      '预计,',
    )
    .match(
      /(?:预测|预计|预期|展望)[, ]*(20\d\d)年([\p{L}\d、和及-]{3,55}?)(平均售价|出货量|销售额|营收|产量|销量|价格)(?:\(ASP\))?将?分别(?:温和)?(上涨|增长|下降|下跌)(\d+(?:\.\d+)?%(?:[、及和]\d+(?:\.\d+)?%){1,5})(?=[,。;！\s]|$)/u,
    );
  if (!m) return;
  const labels = m[2].split(/[、和及]/);
  const sign = /下跌|下降/.test(m[4]) ? -1 : 1;
  const values = m[5]
    .split(/[、及和]/)
    .map((x) => sign * Number(x.slice(0, -1)));
  if (
    labels.length !== values.length ||
    new Set(labels).size !== labels.length ||
    labels.some((l) => !l || l.length > 10) ||
    !values.every(Number.isFinite)
  )
    return;
  return {
    labels,
    values,
    unit: '%',
    caption: m[1] + ' 年' + m[3] + '变动预测',
  };
}

// Keep the three scenarios together. Percent changes are not unit prices.
export function scenarioPrices(text: string) {
  const m = text
    .normalize('NFKC')
    .match(
      /(20\d\d)年([\p{L}\d]{2,16})价格基准为每(GB|吨|件|台)约?(\d+(?:\.\d+)?)(美元|元),(20\d\d)年悲观情景为(\d+(?:\.\d+)?)\5\/\3,下跌(\d+(?:\.\d+)?)%;基准情景为(\d+(?:\.\d+)?)\5\/\3,下跌(\d+(?:\.\d+)?)%;乐观情景为(\d+(?:\.\d+)?)\5\/\3,下跌(\d+(?:\.\d+)?)%(?=[,。;\s]|$)/u,
    );
  if (!m || m[6] <= m[1]) return;
  const base = Number(m[4]);
  const values = [Number(m[7]), Number(m[9]), Number(m[11])];
  if (
    !Number.isFinite(base) ||
    base <= 0 ||
    values.some(
      (v, i) =>
        !Number.isFinite(v) ||
        v >= base ||
        (i > 0 && v <= values[i - 1]) ||
        Math.abs((1 - v / base) * 100 - Number(m[8 + 2 * i])) > 0.51,
    )
  )
    return;
  return {
    labels: ['悲观', '基准', '乐观'],
    values,
    unit: m[5] + '/' + m[3],
    caption: m[6] + ' 年' + m[2] + '价格情景预测',
  };
}

// Each period must have exactly one explicit value, in source order.
export function annualForecast(text: string) {
  const m = text
    .normalize('NFKC')
    .match(
      /((?:20\d{2}年[、和及]){1,5}20\d{2}年)的?([\p{L}]{2,14}?)预测分别为(-?\d+(?:\.\d+)?%(?:[、和及]-?\d+(?:\.\d+)?%){1,5})(?=[,;。\s]|$)/u,
    );
  if (!m) return;
  const labels = m[1].split(/[、和及]/);
  const values = m[3].split(/[、和及]/).map((v) => Number(v.slice(0, -1)));
  if (
    values.length !== labels.length ||
    !values.every(Number.isFinite) ||
    labels.some((l, i) => i > 0 && l <= labels[i - 1])
  )
    return;
  return { labels, values, unit: '%', caption: m[2] + '预测' };
}

// Require a repeated metric and the same unit, with no missing or guessed values.
export function historicalSeries(text: string) {
  const rows = [
    ...text
      .normalize('NFKC')
      .matchAll(
        /(?:^|[,;。\s])(20\d{2}年|Q[1-4])\s*([\p{L}]{1,14}?)(?:达到|为|达|:|=)\s*(-?\d+(?:\.\d+)?)\s*(万亿元|亿元|万元|美元|元|万台|万辆|万吨|台|辆|吨|万人|人|%)(?=$|[,;。\s])/gu,
      ),
  ];
  if (rows.length < 2 || rows.length > 12) return;
  const [, period, metric, , unit] = rows[0];
  if (
    rows.some(
      (r) =>
        r[2] !== metric ||
        r[4] !== unit ||
        r[1].startsWith('Q') !== period.startsWith('Q'),
    )
  )
    return;
  if (rows.some((r, i) => i > 0 && r[1] <= rows[i - 1][1])) return;
  const values = rows.map((r) => Number(r[3]));
  if (!values.every(Number.isFinite)) return;
  return {
    labels: rows.map((r) => r[1]),
    values,
    unit,
    caption: metric + ' · ' + unit,
  };
}

// Retain inequality semantics in the caption and every data label.
export function coverageBounds(text: string) {
  const match = text
    .normalize('NFKC')
    .match(
      /([A-Za-z]{2,10}|[\u4e00-\u9fa5]{2,8})覆盖的([A-Za-z][\w-]{0,11})(出货量|订单量|销售额|产量)已?超过(\d+(?:\.\d+)?)%,\s*([A-Za-z][\w-]{0,11})已?超过(\d+(?:\.\d+)?)%(?=[,;。\s]|$)/,
    );
  if (!match || match[2] === match[5]) return;
  const values = [Number(match[4]), Number(match[6])];
  if (values.some((v) => v >= 100)) return;
  return {
    labels: [match[2], match[5]],
    values,
    unit: '%',
    lowerBound: true,
    caption: match[1] + ' 覆盖的' + match[3] + '比例 · 图示为下限',
  };
}

export function selectCharts(
  plans: PagePlanning[],
  outline: Outline,
  brief: string,
  style: StyleSpec,
  language: string,
  evidence: { id: number; text: string }[] = [],
) {
  const charts = new Map<number, Chart>();
  if (/不要图表|无需图表|no charts/i.test(brief)) return charts;
  const en = language.startsWith('en');
  const theme = {
    ink: style.colorScheme === 'light' ? '#1E293B' : '#E2E8F0',
    background: style.colorScheme === 'light' ? '#F1F5F9' : '#121D30',
    accent: style.colorScheme === 'light' ? '#0369A1' : '#56D4EA',
  };
  const body = plans.filter(
    (p) => p.pageIndex > 1 && p.pageIndex < plans.length,
  );
  const item = (p: PagePlanning) => outline.items[p.pageIndex - 1];
  const limit = Math.min(body.length, Math.ceil((plans.length * 2) / 3));
  const seen = new Set<string>();
  const grouped = new Map<number, { name: string }>();
  const pageChart =
    /第\s*(\d+)\s*页[^。；，,]{0,14}(?:折线图|柱状图|条形图|环形图|饼图)/;
  let pending: RegExpMatchArray | null = null;
  for (const line of brief.split(/[。；;\n]/)) {
    pending = line.match(pageChart) ?? pending;
    const numeric = readSeries(line);
    if (!numeric || seen.has(JSON.stringify(numeric))) continue;
    seen.add(JSON.stringify(numeric));
    const requested = pending;
    pending = null;
    if (
      !requested &&
      numeric.caption &&
      numeric.unit &&
      /同图|同一张图|多系列|同一图|同轴|on one chart/i.test(brief)
    ) {
      const existing = [...charts.entries()].reverse().find(([page, c]) => {
        const meta = grouped.get(page);
        return (
          meta &&
          c.kind !== 'donut' &&
          c.unit === numeric.unit &&
          c.labels.length === numeric.labels.length &&
          c.labels.every((l, i) => l === numeric.labels[i]) &&
          meta.name !== numeric.caption &&
          !c.series?.some((s) => s.name === numeric.caption) &&
          (c.series?.length || 1) < 3
        );
      });
      if (existing) {
        const [page, c] = existing,
          first = grouped.get(page)!;
        c.series ??= [{ name: first.name, values: c.values! }];
        c.series.push({ name: numeric.caption, values: numeric.values });
        c.caption = [
          en ? 'Comparison' : '同口径对比',
          c.unit,
          /模拟|假设|示例数据|simulated/i.test(brief)
            ? en
              ? 'Simulated data'
              : '模拟数据'
            : '',
        ]
          .filter(Boolean)
          .join(' · ');
        continue;
      }
    }
    const available = body.filter((p) => !charts.has(p.pageIndex));
    const score = (p: PagePlanning) => {
      const context = [
        p.title,
        item(p).purpose,
        JSON.stringify(p.contentBlocks),
      ].join(' ');
      return (
        (numeric.caption && context.includes(numeric.caption) ? 30 : 0) +
        numeric.labels.filter((l) => context.includes(l)).length +
        (['bar', 'line'].includes(item(p).visual || '') ? 3 : 0) +
        (p.pageType === 'metrics' ? 2 : 0)
      );
    };
    const target =
      available.find((p) => p.pageIndex === Number(requested?.[1])) ??
      available.sort((a, b) => score(b) - score(a))[0];
    if (target) {
      const temporal = numeric.labels.every((l) =>
        /^(?:Q[1-4]|\d{4}年?|\d{1,2}月|第?[一二三四1-4]季度)$/i.test(l),
      );
      const simulated = /模拟|假设|示例数据|simulated|hypothetical/i.test(
        brief,
      );
      const source = simulated ? (en ? 'Simulated data' : '模拟数据') : '';
      const diff = Number(
        (numeric.values[numeric.values.length - 1] - numeric.values[0]).toFixed(
          6,
        ),
      );
      const delta =
        temporal && numeric.unit === '%'
          ? (en ? 'Net change ' : '首尾变化 ') +
            (diff > 0 ? '+' : '') +
            diff +
            (en ? ' pp' : ' 个百分点')
          : '';
      const shares =
        !temporal &&
        numeric.unit === '%' &&
        numeric.values.every((v) => v >= 0) &&
        Math.abs(numeric.values.reduce((a, b) => a + b, 0) - 100) < 1e-6 &&
        (requested
          ? /环形图|饼图/.test(requested[0])
          : /占比|构成|份额|环形图|饼图|share|composition/i.test(line));
      if (numeric.caption)
        grouped.set(target.pageIndex, { name: numeric.caption });
      charts.set(target.pageIndex, {
        ...theme,
        ...numeric,
        kind: shares
          ? 'donut'
          : requested
            ? requested[0].includes('折线图')
              ? 'line'
              : 'bar'
            : temporal && item(target).visual !== 'bar'
              ? 'line'
              : 'bar',
        caption: [numeric.caption, numeric.unit, source, delta]
          .filter(Boolean)
          .join(' · '),
      });
    }
  }
  if (!en) {
    const used = new Set<string>();
    for (const p of body) {
      if (charts.size >= body.length) break;
      if (charts.has(p.pageIndex)) continue;
      const copy = JSON.stringify(p.contentBlocks);
      for (const e of evidence) {
        if (!item(p).evidenceIds?.includes(e.id)) continue;
        const bounds = coverageBounds(e.text);
        if (
          bounds &&
          !used.has(bounds.caption) &&
          bounds.labels.every((l) => copy.includes(l)) &&
          bounds.values.every((v) => copy.includes(v + '%'))
        ) {
          charts.set(p.pageIndex, { ...theme, ...bounds, kind: 'bar' });
          used.add(bounds.caption);
          break;
        }
        const scenarios = scenarioPrices(e.text);
        if (
          scenarios &&
          !used.has(scenarios.caption) &&
          copy.includes('情景') &&
          copy.includes(scenarios.caption.slice(0, 4)) &&
          scenarios.values.every((v) =>
            new RegExp(
              '(?:^|[^0-9.])' + String(v).replace('.', '\\.') + '(?![0-9.%])',
            ).test(copy),
          )
        ) {
          charts.set(p.pageIndex, { ...theme, ...scenarios, kind: 'bar' });
          used.add(scenarios.caption);
          break;
        }
        const forecast = annualForecast(e.text);
        if (
          forecast &&
          !used.has(JSON.stringify(forecast)) &&
          copy.includes(forecast.caption.slice(0, -2)) &&
          forecast.labels.some((label) => copy.includes(label.slice(0, 4))) &&
          forecast.values.some((v) => copy.includes(String(v) + '%'))
        ) {
          charts.set(p.pageIndex, { ...theme, ...forecast, kind: 'line' });
          used.add(JSON.stringify(forecast));
          break;
        }
        const history = historicalSeries(e.text);
        if (
          history &&
          !used.has(JSON.stringify(history)) &&
          copy.includes(history.caption.split(' · ')[0]) &&
          history.values.some((v) => copy.includes(String(v) + history.unit))
        ) {
          charts.set(p.pageIndex, { ...theme, ...history, kind: 'line' });
          used.add(JSON.stringify(history));
          break;
        }
        const series = forecastSeries(e.text);
        if (
          !series ||
          used.has(JSON.stringify(series)) ||
          !copy.includes(series.caption.slice(0, 4)) ||
          !series.values.some((v) => copy.includes(Math.abs(v) + '%'))
        )
          continue;
        charts.set(p.pageIndex, { ...theme, ...series, kind: 'bar' });
        used.add(JSON.stringify(series));
        break;
      }
    }
  }
  const priority = (p: PagePlanning) =>
    ['flow', 'map'].includes(item(p).visual || '')
      ? 2
      : p.pageType === 'timeline'
        ? 1
        : 0;
  for (const p of body.sort((a, b) => priority(b) - priority(a))) {
    if (charts.size >= limit || charts.has(p.pageIndex)) continue;
    const cards = p.contentBlocks.find((b) => b.type === 'card')?.content;
    if (!Array.isArray(cards) || cards.length < 2 || cards.length > 4) continue;
    const labels = cards.map((c) => String(c.title || '').trim());
    if (
      labels.some((s) => !s || s.length > 18) ||
      new Set(labels).size !== labels.length
    )
      continue;
    const compare =
      p.pageType === 'comparison' ||
      item(p).specialist === 'comparison' ||
      /口径|分歧|对比|差异|不等于|情景|共识/.test(p.title);
    const flow =
      !compare &&
      !/门槛|约束|障碍|因素|风险|信号|机制|条件/.test(p.title) &&
      (item(p).visual === 'flow' || p.pageType === 'timeline');
    charts.set(p.pageIndex, {
      ...theme,
      kind: flow ? 'flow' : 'map',
      labels,
      unit: '',
      caption: compare
        ? en
          ? 'Comparison'
          : '对比维度'
        : flow
          ? en
            ? 'Process'
            : '执行流程'
          : en
            ? 'Key factors'
            : '关键因素',
    });
  }
  return charts;
}

export function renderChart(c: Chart) {
  const instance = echarts.init(null, undefined, {
    renderer: 'svg',
    ssr: true,
    width: 560,
    height: 380,
  });
  const base = {
    animation: false,
    backgroundColor: c.background,
    textStyle: { fontFamily: 'sans-serif', color: c.ink },
  };
  try {
    if (c.values && c.kind === 'donut') {
      instance.setOption({
        ...base,
        color: segmentColors,
        legend: {
          orient: 'vertical',
          right: 18,
          top: 'middle',
          itemGap: 18,
          textStyle: { color: c.ink, fontSize: 15 },
          formatter: (label: string) =>
            label + '  ' + c.values![c.labels.indexOf(label)] + '%',
        },
        series: [
          {
            type: 'pie',
            radius: [79, 137],
            center: [151, 190],
            label: { show: false },
            itemStyle: { borderWidth: 3, borderColor: c.background },
            data: c.values.map((value, i) => ({ name: c.labels[i], value })),
          },
        ],
      });
    } else if (c.values && (c.kind === 'line' || c.kind === 'bar')) {
      const groups = c.series ?? [{ name: c.caption, values: c.values }];
      instance.setOption({
        ...base,
        legend: {
          show: groups.length > 1,
          top: 6,
          textStyle: { color: c.ink, fontSize: 14 },
        },
        grid: { top: 56, left: 24, right: 28, bottom: 30, containLabel: true },
        xAxis: {
          type: 'category',
          data: c.labels,
          axisLabel: {
            interval:
              c.labels.length > 8 && c.labels.some((l) => l.length > 5)
                ? 'auto'
                : 0,
            color: c.ink,
            fontSize: 16,
            rotate:
              c.labels.length > 7 || c.labels.some((l) => l.length > 5)
                ? 32
                : 0,
          },
        },
        yAxis: {
          type: 'value',
          axisLabel: { color: c.ink, fontSize: 15 },
          splitLine: { lineStyle: { opacity: 0.13 } },
        },
        series: groups.map((g, i) => ({
          name: g.name,
          type: c.kind,
          data:
            c.kind === 'line' && groups.length > 1
              ? g.values.map((value, col) => ({
                  value,
                  label: {
                    position:
                      value === Math.min(...groups.map((s) => s.values[col]))
                        ? 'bottom'
                        : 'top',
                  },
                }))
              : g.values,
          barMaxWidth: 54,
          symbolSize: 9,
          lineStyle: { width: 3 },
          itemStyle: {
            color: i === 0 ? c.accent : segmentColors[i],
            borderRadius: 4,
          },
          labelLayout: { hideOverlap: true },
          label: {
            show: true,
            formatter: (c.lowerBound ? '>' : '') + '{c}' + c.unit,
            position: 'top',
            fontWeight: 700,
            fontSize: groups.length > 1 || c.labels.length > 7 ? 13 : 17,
            color: c.ink,
          },
        })),
      });
    } else {
      const { boxes, edges } = diagram(c);
      instance.setOption({
        ...base,
        graphic: [
          ...edges.map((shape) => ({
            type: 'line',
            shape,
            style: { stroke: c.accent, lineWidth: 3 },
          })),
          ...boxes.flatMap(({ x, y, width, height, name, fill }) => [
            {
              type: 'rect',
              shape: { x, y, width, height, r: 12 },
              style: { fill },
            },
            {
              type: 'text',
              style: {
                text: name,
                x: x + width / 2,
                y: y + height / 2,
                align: 'center',
                verticalAlign: 'middle',
                fill: c.background,
                font: 'bold 19px sans-serif',
              },
            },
          ]),
        ],
      });
    }
    return (
      'data:image/svg+xml;base64,' +
      Buffer.from(instance.renderToSVGString()).toString('base64')
    );
  } finally {
    instance.dispose();
  }
}

export function diagram(c: Chart) {
  const flow = c.kind === 'flow';
  const boxes = c.labels.map((label, i) => ({
    name: flow ? `${i + 1}   ${label}` : label,
    x: flow ? 80 : 225,
    y: 22 + (i * 276) / (c.labels.length - 1),
    width: flow ? 400 : 320,
    height: 60,
    fill: c.accent,
  }));
  const edges = boxes.slice(flow ? 1 : 0).map((b, i) => ({
    x1: flow ? 280 : 169,
    y1: flow ? boxes[i].y + 60 : 190,
    x2: flow ? 280 : b.x,
    y2: flow ? b.y : b.y + 30,
  }));
  if (!flow)
    boxes.push({
      name: c.caption,
      x: 15,
      y: 160,
      width: 154,
      height: 60,
      fill: c.ink,
    });
  return { boxes, edges };
}
