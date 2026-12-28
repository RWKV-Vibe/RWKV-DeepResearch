import { renderChart,type Chart } from "./charts.js";
import type { PagePlanning } from '../schemas.js';
import { escapeHTML as esc } from './page-renderer.js';

const number = (n: number) => String(n).padStart(2, '0');

// A line field drawn at slide resolution, with no remote assets.
function field() {
  return `<svg width="490" height="490" viewBox="0 0 490 490" aria-hidden="true" style="color:var(--accent)">
    ${Array.from(
      { length: 42 },
      (_, i) =>
        `<ellipse cx="245" cy="245" rx="218" ry="${66 + i * 2}" transform="rotate(${i * 4.3} 245 245)" fill="none" stroke="${i < 22 ? 'currentColor' : 'var(--accent-secondary)'}" stroke-width="1.7"/>`,
    ).join('')}</svg>`;
}

function headline(value: string) {
  const mixed = value.match(/^([A-Za-z0-9 .+-]{2,16})\s+([\p{Script=Han}]{2,7})$/u);
  if (mixed) return esc(mixed[1]) + '<br>' + esc(mixed[2]);
  const words = new Intl.Segmenter('zh', { granularity: 'word' }).segment(value);
  return Array.from(words, ({ segment }) =>
    segment.length > 1 && segment.length < 10
      ? `<span style="white-space:nowrap">${esc(segment)}</span>`
      : esc(segment),
  ).join('');
}

export function renderEditorial(
  plan: PagePlanning,
  title: string,
  deck: string,
  chart?:Chart,
): string | null {
  const blocks = plan.contentBlocks;
  const lead = blocks.find((b) => b.type === 'subheading')?.content;
  if (typeof lead !== 'string' || !lead.trim() || lead.length > 130)
    return null;
  const cover = plan.pageType === 'cover';
  const head = cover ? deck : title;
  const shell =
    'width:1280px;height:720px;padding:62px 78px;display:flex;flex-direction:column;overflow-wrap:anywhere';
  const accent = 'color:var(--accent);font-weight:700';
  const leadHtml = `<div style="font-size:28px;text-wrap:balance;line-height:1.5;opacity:.82;margin-top:20px">${esc(lead)}</div>`;
  if (cover)
    return `<div style="${shell};flex-direction:row;align-items:center;gap:30px;background:radial-gradient(circle at 75% 50%,color-mix(in srgb,var(--accent) 13%,transparent),transparent 38%)">
    <div style="flex:1"><div style="height:8px;width:90px;background:var(--accent);margin-bottom:42px"></div>
    <h1 style="font-size:${head.length > 22 ? 56 : 76}px;text-wrap:balance">${headline(head)}</h1>${leadHtml}</div>${field()}</div>`;

  const cards = blocks.find((b) => b.type === 'card')?.content;
  if (
    !Array.isArray(cards) ||
    cards.length < 2 ||
    cards.length > 4 ||
    cards.some(
      (c) =>
        typeof c?.title !== 'string' ||
        !c.title ||
        !c.desc ||
        typeof c.desc !== 'string' ||
        c.title.length > 46 ||
        c.desc.length > 145,
    ) ||
    new Set(cards.map((c) => c.title.trim())).size !== cards.length
  )
    return null;
  if(chart){
    const dense=cards.length===4 || cards.some(c=>c.desc.length>65);
    const image=renderChart(chart);
    const info=Buffer.from(JSON.stringify(chart)).toString("base64");
    return `<div style="${shell};padding:46px 62px">
      <div style="${accent};font-size:18px;margin-bottom:12px">${number(plan.pageIndex)}　/　${esc(deck)}</div>
      <h1 style="font-size:${head.length>22?38:47}px">${headline(head)}</h1>
      <div style="font-size:24px;margin-top:10px;opacity:.86">${esc(lead)}</div>
      <div style="display:grid;grid-template-columns:560px 1fr;gap:42px;align-items:center;flex:1">
        <div><img data-echart="${info}" alt="${esc(chart.caption)}" style="display:block;width:560px;height:380px;border-radius:12px" src="${image}"/>
        <div style="margin-top:9px;font-size:16px;opacity:.78">${esc(chart.caption)}</div></div>
        <div>${cards.map(c=>`<div style="padding:${dense?5:10}px 0;border-top:1px solid var(--card-border)">
          <div style="${accent};font-size:${dense?21:24}px">${esc(c.title)}</div>
          <div style="font-size:${dense?19:21}px;line-height:${dense?1.35:1.45};margin-top:4px">${esc(c.desc)}</div></div>`).join("")}</div>
      </div></div>`;
  }
  const end = ['end', 'summary'].includes(plan.pageType);
  const flow = plan.pageType === 'timeline';
  const split = !flow && cards.length === 3 && plan.pageIndex % 2 === 0;
  const heading = `<div style="${accent};font-size:19px;letter-spacing:1px;margin-bottom:24px">${number(plan.pageIndex)}　/　${esc(deck)}</div>
    <h1 style="font-size:${head.length > 24 ? 44 : 54}px;text-wrap:balance">${headline(head)}</h1>${leadHtml}`;
  const rows = cards
    .map(
      (
        c,
        i,
      ) => `<div style="border-top:2px solid var(--card-border);padding:24px 0;display:grid;grid-template-columns:56px 1fr;gap:12px">
    <div style="${accent};font-size:26px">${number(i + 1)}</div><div><div style="font-size:31px;font-weight:700">${esc(c.title)}</div>
    <div style="font-size:23px;opacity:.83;margin-top:8px">${esc(c.desc)}</div></div></div>`,
    )
    .join('');
  if (end)
    return `<div style="${shell};justify-content:center;background:linear-gradient(110deg,color-mix(in srgb,var(--accent) 9%,transparent),transparent 66%)">
    ${heading}
    <div style="margin-top:44px">${cards
      .map(
        (
          c,
        ) => `<div style="display:grid;grid-template-columns:70px 290px 1fr;align-items:center;border-top:1px solid var(--card-border);padding:${cards.length === 4 ? 13 : 22}px 0;gap:16px">
      <div style="${accent};font-size:28px">↗</div><div style="font-size:29px;font-weight:700">${esc(c.title)}</div>
      <div style="font-size:24px;opacity:.88">${esc(c.desc)}</div></div>`,
      )
      .join('')}</div></div>`;
  if (split)
    return `<div style="${shell};display:grid;grid-template-columns:40% 1fr;gap:72px;align-items:center"><div>${heading}</div><div>${rows}</div></div>`;
  const grid = cards.length === 4 && !flow;
  return `<div style="${shell}"><div>${heading}</div>
    <div style="flex:1;display:grid;align-content:center;grid-template-columns:repeat(${grid ? 2 : cards.length},1fr);gap:24px;padding-top:26px">
    ${cards
      .map(
        (
          c,
          i,
        ) => `<div style="border-top:3px solid var(--accent);padding:12px 10px 0 0">
      <div style="${accent};font-size:${grid ? 19 : 38}px">${number(i + 1)}${flow && i < cards.length - 1 ? '　→' : ''}</div>
      <div style="font-weight:700;font-size:${grid ? 27 : 32}px;margin:6px 0 8px">${esc(c.title)}</div>
      <div style="font-size:${grid ? 21 : 24}px;line-height:1.55;opacity:.85">${esc(c.desc)}</div></div>`,
      )
      .join('')}</div></div>`;
}
