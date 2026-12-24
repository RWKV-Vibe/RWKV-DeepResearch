import type { NextApiRequest, NextApiResponse } from 'next';
import { renderToStaticMarkup } from 'react-dom/server';
import { z } from 'zod';
import { pairedMeasures } from '@/lib/agents/search/rwkvScope';
import { sendReportPdf } from '@/lib/utils/sendReportPdf';

export const config = {
  api: { bodyParser: { sizeLimit: '1mb' }, responseLimit: false },
};
const reportSchema = z.object({
  asked: z.string().trim().min(1).max(2000),
  quick: z.boolean(),
  summary: z.string().max(60000),
  research: z
    .array(
      z.object({
        question: z.string().max(4000),
        answer: z.string().max(20000),
        evidence: z
          .array(
            z.object({
              text: z.string().max(8000),
              source: z.number().int().positive(),
            }),
          )
          .max(32),
      }),
    )
    .min(1)
    .max(12),
  sources: z
    .array(
      z.object({
        title: z.string().max(5000),
        url: z.url({ protocol: /^https?$/ }),
      }),
    )
    .max(100),
});
type Data = z.infer<typeof reportSchema>;
const css = `
@page{size:A4;margin:17mm 18mm 19mm}
*{box-sizing:border-box}
body{margin:0;color:#1e3144;font:10.8pt/1.75 "PingFang SC","Noto Sans CJK SC",sans-serif;overflow-wrap:anywhere;-webkit-print-color-adjust:exact}
header{border-top:3pt solid #116961;padding-top:9pt;display:flex;justify-content:space-between;align-items:center;font-size:9pt;letter-spacing:1pt;color:#116961;font-weight:600}
time,small{color:#56717e;font-size:9pt;letter-spacing:0;font-weight:400}
header,h1,h2,h3,caption{break-after:avoid}.ref:nth-last-child(2){break-after:avoid}
.scope{color:#486071;font-size:10pt;margin-top:-7pt;white-space:pre-line}
.refs{break-inside:avoid}
h1{font-size:18pt;line-height:1.5;margin:13pt 0 15pt;text-wrap:pretty}
h2{font-size:13.5pt;margin:17pt 0 8pt;padding-top:7pt;border-top:.7pt solid #bccfd5}
h2 span{font-size:10pt;color:#117368;margin-right:10pt}
h3{font-size:11.5pt;line-height:1.55;margin:11pt 0 4pt}
p{margin:0 0 8pt;white-space:pre-wrap;orphans:3;widows:3}
a{color:#076661;text-decoration:none}
sup{white-space:nowrap;line-height:0;font-size:8pt;margin-left:3pt}
table{border-collapse:collapse;width:100%;margin:6pt 0 12pt;break-inside:avoid;font-variant-numeric:tabular-nums}
caption{text-align:left;font-weight:600;margin-bottom:6pt}
th,td{padding:5pt 10pt;text-align:left;border-bottom:.6pt solid #cddede}
thead{color:white;background:#145953}tbody tr:nth-child(odd){background:#eff6f5}
blockquote{margin:5pt 0 9pt;border-left:2pt solid #90b7b4;padding:2pt 0 2pt 10pt;font-size:9.5pt;color:#41586b;break-inside:avoid;white-space:pre-wrap}
.ref{break-inside:avoid;line-height:1.5;font-size:10pt;margin:7pt 0;padding-left:26pt;position:relative}
.ref b{position:absolute;left:0}
.ref small{display:block;font-size:8pt}
`;
function Document({ asked, quick, summary, research, sources }: Data) {
  const evidence = research.flatMap((r) => r.evidence);
  const ids = [...new Set(evidence.map((e) => e.source))].sort((a, b) => a - b);
  const link = (n: number) => (
    <sup key={n}>
      <a href={sources[n - 1].url}>[{n}]</a>
    </sup>
  );
  const heading = (i: number, title: string) => (
    <h2>
      <span>{String(i).padStart(2, '0')}</span>
      {title}
    </h2>
  );
  const compact = (s: string) => s.replace(/\s/g, '');
  const summaryText = compact(summary);
  const shown = new Set<string>();
  const sections = research
    .map((item, i) => {
      const repeat = summaryText.includes(compact(item.answer));
      const quotes = item.evidence.filter((e) => {
        const k = e.source + ' ' + e.text;
        if (
          shown.has(k) ||
          summaryText.includes(compact(e.text)) ||
          compact(item.answer).includes(compact(e.text))
        )
          return false;
        shown.add(k);
        return true;
      });
      if (repeat && (!quick || !quotes.length) && item.evidence.length)
        return null;
      return (
        <section key={i}>
          {!quick && <h3>{item.question}</h3>}
          {!repeat &&
            item.answer.split(/\n{2,}/).map((paragraph, j, parts) => (
              <p key={j}>
                {paragraph}
                {j === parts.length - 1 &&
                  [...new Set(item.evidence.map((e) => e.source))].map(link)}
              </p>
            ))}
          {!item.answer && !item.evidence.length && <p>未获得可核对的回答。</p>}
          {(quick || !item.answer || item.answer.startsWith('本节未能')
            ? quotes
            : []
          ).map((e, j) => (
            <blockquote key={j}>
              {!quick && e.text.length > 380
                ? e.text.slice(0, 380).trimEnd() + '…'
                : e.text}
              {link(e.source)}
            </blockquote>
          ))}
        </section>
      );
    })
    .filter(Boolean);
  const title = asked.match(/^.{6,60}?[？?。\n]/u)?.[0] ?? asked;
  const scope = asked.slice(title.length).trim();
  let number = 0;
  return (
    <html lang="zh-CN">
      {/* This is standalone HTML for the offline print engine. */}
      {/* eslint-disable-next-line @next/next/no-head-element */}
      <head>
        <meta charSet="utf-8" />
        <meta
          httpEquiv="Content-Security-Policy"
          content="default-src 'none';style-src 'unsafe-inline'"
        />
        <title>{asked}</title>
        <style>{css}</style>
      </head>
      <body>
        <header>
          RWKV　/　{quick ? '快速搜索' : '深入分析'}
          <time>
            导出于{' '}
            {new Date().toLocaleDateString('zh-CN', {
              timeZone: 'Asia/Shanghai',
            })}
            　·　引用 {ids.length} 个来源
          </time>
        </header>
        <h1 style={title.length > 80 ? { fontSize: '13pt' } : undefined}>
          {title}
        </h1>
        {scope && <p className="scope">{scope}</p>}
        {summary && heading(++number, quick ? '回答' : '执行摘要')}
        {summary
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean)
          .map((line, i) => {
            const exact = evidence.find((e) => e.text.trim() === line);
            const cite = exact && link(exact.source);
            const pair = exact && pairedMeasures(line);
            if (!pair)
              return (
                <p key={i}>
                  {line.replace(/^[”’]/, '')}
                  {cite}
                </p>
              );
            return (
              <div key={i}>
                <table>
                  <caption>
                    {pair.subject.replace(
                      /^[^，。]{1,16}(?:显示|指出|介绍)，/,
                      '',
                    )}
                    {cite}
                  </caption>
                  <thead>
                    <tr>
                      <th>指标</th>
                      <th>数值</th>
                      <th>同比变化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pair.rows.map((r) => (
                      <tr key={r.label}>
                        <th>{r.label}</th>
                        <td>{r.value}</td>
                        <td>{r.change}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {pair.tail && (
                  <p>
                    {pair.tail}
                    {cite}
                  </p>
                )}
              </div>
            );
          })}
        {sections.length > 0 &&
          heading(++number, quick ? '引用原文' : '分项分析')}
        {sections}
        <section className={ids.length <= 10 ? 'refs' : undefined}>
          {ids.length > 0 && heading(++number, '参考来源')}
          {ids.map((n) => {
            const s = sources[n - 1];
            return (
              <div key={n} className="ref">
                <a href={s.url}>
                  <b>[{n}]</b>
                  {s.title || new URL(s.url).hostname}
                  <small>{s.url}</small>
                </a>
              </div>
            );
          })}
        </section>
      </body>
    </html>
  );
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== 'POST') return void res.status(405).end();
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    return void res.status(415).end();
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) return void res.status(400).end();
  const data = parsed.data;
  if (
    data.research.some((r) =>
      r.evidence.some((e) => e.source > data.sources.length),
    )
  )
    return void res.status(422).end();
  try {
    await sendReportPdf(
      res,
      '<!doctype html>' + renderToStaticMarkup(<Document {...data} />),
    );
  } catch {
    if (!res.headersSent) res.status(503).end();
  }
}
