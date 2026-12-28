'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, LoaderCircle, Presentation as Slides } from 'lucide-react';

const roles: Record<string, string> = {
  case: '案例分析',
  comparison: '方案评估',
  metrics: '数据分析',
  timeline: '流程设计',
  summary: '决策建议',
  content: '原理讲解',
};
type Page = {
  specialist?: string;
  index: number;
  title: string;
  purpose: string;
};
type Block = {
  type: string;
  content: string | { title: string; desc: string }[];
};
type Event = {
  type: string;
  step: string;
  status: string;
  detail?: string;
  text: string;
  message: string;
  pageIndex: number;
  batch?: { phase: string; pages: number[] };
  snapshot?: {
    src?: string;
    points?: number;
    goal: string;
    audience: string;
    storyline: string;
    items: Page[];
    plans: {
      pageIndex: number;
      title: string;
      speakerNotes?: string;
      contentBlocks: Block[];
    }[];
  };
  result?: { previewUrl: string; pptxUrl: string; pdfUrl: string };
};
type State = {
  stage: string;
  plan: string;
  outline: string;
  pages: Page[];
  charts?: Record<number, { src: string; caption: string }>;
  extra?: Record<number, string>;
  challenges?: Record<number, string>;
  tasks?: number;
  points?: Record<number, number>;
  chartReview?: string;
  accepted?: number;
  checked?: number;
  review?: string;
  warning?: string;
  notes?: string[];
  engine?: string;
  drafts: string[];
  received: number[];
  requests: number;
  result?: Event['result'];
  error?: string;
};
function copy(raw: string) {
  return Array.from(
    raw.matchAll(
      /"(goal|topic|audience|title|storyline|purpose|content|desc|lead|speakerNotes|notes|example|check)"\s*:\s*"((?:\\.|[^"\\])*)/g,
    ),
    ([, key, value]) => {
      let text = value;
      try {
        text = JSON.parse('"' + value + '"');
      } catch {}
      return (
        (key === 'desc'
          ? ' · '
          : key === 'speakerNotes' || key === 'notes'
            ? '\n讲稿　'
            : '\n') + text
      );
    },
  )
    .join('')
    .trim();
}

export default function Presentation({
  prompt,
  onFinish,
  onEngine,
}: {
  prompt: string;
  onFinish: () => void;
  onEngine?: (label: string) => void;
}) {
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const [view, setView] = useState<State>({
    stage: 'DeepSeek 正在规划',
    plan: '',
    outline: '',
    pages: [],
    drafts: [],
    received: [],
    requests: 0,
  });
  useEffect(() => {
    if (view.engine) onEngine?.(view.engine);
  }, [view.engine, onEngine]);
  useEffect(() => {
    const abort = new AbortController();
    const state: State = {
      stage: 'DeepSeek 正在规划',
      plan: '',
      outline: '',
      pages: [],
      drafts: [],
      received: [],
      requests: 0,
    };
    const raw: Record<string, string> = {};
    let frame = 0;
    function paint() {
      frame = 0;
      if (!abort.signal.aborted)
        setView({
          ...state,
          drafts: [...state.drafts],
          received: [...state.received],
        });
    }
    function accept(e: Event) {
      const s = e.snapshot;
      if (e.type === 'error') throw Error(e.message);
      if (e.status === 'start') {
        const phases: Record<string, string> = {
          'llm.outline': 'DeepSeek 正在编排大纲',
          'llm.style': 'DeepSeek 正在确定版式',
          'llm.page-html': '正在生成页面布局',
          autofit: '正在适配文字与画布',
          qa: '正在检查文字重叠与溢出',
          repair: '正在修复版式',
          pdf: '正在导出 PDF',
          pptx: '正在写入可编辑文字与讲稿',
        };
        if (phases[e.step]) state.stage = phases[e.step];
      }
      if (e.step === 'research') {
        state.engine = e.status === 'start' ? 'DeepResearch' : 'DeepSeek';
        state.stage = e.message;
      }
      if (e.step === 'agent.redraft') state.stage = e.message;
      if (e.step === 'agent.readCharts') {
        state.engine = 'RWKV 读图';
        state.stage = e.message;
        if (e.status === 'done') state.chartReview = e.message;
      }
      if (e.step === 'agent.facts') state.stage = e.message;
      if (e.step === 'agent.recheck') {
        state.stage = e.message;
        state.warning = undefined;
      }
      if (e.step === 'quality' && e.message)
        state.warning = [state.warning, e.message].filter(Boolean).join(' ');
      if (e.step === 'llm.editor' && e.status === 'error')
        state.warning = e.message;
      if (e.type === 'delta') {
        const id = e.step + (e.pageIndex || '');
        raw[id] = (raw[id] || '') + e.text;
        if (e.step === 'requirement') state.plan = copy(raw[id]);
        if (e.step === 'outline') state.outline = copy(raw[id]);
        if (e.step === 'draft') {
          state.drafts[e.pageIndex] = copy(raw[id]);
          state.received[e.pageIndex] = raw[id].length;
        }
        if (e.step === 'challenge')
          state.challenges = {
            ...state.challenges,
            [e.pageIndex]: copy(raw[id]),
          };
        if (e.step === 'supplement') {
          state.extra = { ...state.extra, [e.pageIndex]: copy(raw[id]) };
        }
        if (e.step === 'review') {
          state.review = copy(raw[id]);
          state.stage = 'DeepSeek 正在校对';
        }
      }
      if (
        e.step === 'challenge' &&
        (e.status === 'done' || e.status === 'error')
      ) {
        state.checked = (state.checked || 0) + 1;
        if (e.status === 'done') state.accepted = (state.accepted || 0) + 1;
      }
      if (e.step === 'challenge' && e.status === 'error')
        state.challenges = { ...state.challenges, [e.pageIndex]: '' };
      if (e.step === 'agent.deepen' && e.status === 'start') {
        state.engine = 'RWKV 补写';
        state.stage = e.message;
        state.requests++;
      }
      if (
        e.step === 'agent.chart' &&
        s?.src?.startsWith('data:image/svg+xml;base64,')
      ) {
        state.points = { ...state.points, [e.pageIndex]: s.points || 0 };
        state.charts = {
          ...state.charts,
          [e.pageIndex]: { src: s.src, caption: e.message },
        };
      }
      if (s && e.step === 'requirement') {
        state.plan = s.audience + ' · ' + s.goal;
        state.stage = '编排大纲';
      }
      if (s && e.step === 'outline') {
        state.pages = s.items;
        state.outline = s.storyline;
        state.stage = '准备并行撰写';
      }
      if (e.batch?.phase === '撰写' && e.status === 'start') {
        state.requests++;
        state.engine = 'RWKV · ' + state.pages.length + ' 页并发';
        state.tasks = (state.tasks || 0) + e.batch.pages.length;
        state.stage = 'RWKV 并行撰写正文、反例与验证方法';
      }
      if (e.step === 'llm.editor' && e.status === 'start') {
        state.engine = 'DeepSeek';
        state.stage = 'DeepSeek 正在校对 ' + (e.detail || '') + ' 的论据与讲稿';
      }
      if (s && e.step === 'edited') {
        state.engine = '导出中';
        state.review = '';
        state.extra = undefined;
        state.challenges = undefined;
        state.notes = [];
        state.stage = '排版与导出';
        state.pages = state.pages.map((p) => {
          const plan = s.plans.find((a) => a.pageIndex === p.index);
          if (!plan) return p;
          state.notes![p.index] =
            plan.speakerNotes?.split(/\n\n\[\d+\] /)[0] || '';
          state.drafts[p.index] = plan.contentBlocks
            .filter((b) => b.type !== 'heading')
            .map((b) =>
              Array.isArray(b.content)
                ? b.content
                    .map((c) =>
                      typeof c === 'string' ? c : c.title + ' · ' + c.desc,
                    )
                    .join('\n')
                : b.content,
            )
            .join('\n');
          return {
            ...p,
            title: plan.title,
          };
        });
      }
      if (e.result) {
        state.result = e.result;
        state.stage = e.result.pptxUrl ? '已完成' : 'PPTX 导出失败';
      }
      if (!frame) frame = requestAnimationFrame(paint);
    }
    async function run() {
      const pages = Math.min(
        30,
        Math.max(4, Number(prompt.match(/(\d+)\s*页/)?.[1] || 12)),
      );
      const response = await fetch('/ppt/api/create-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, pages, deepResearch: true }),
        signal: abort.signal,
      });
      if (!response.ok || !response.body) throw Error('生成服务暂不可用');
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let buffer = '';
      while (true) {
        const { value, done } = await reader.read();
        buffer += value || '';
        const lines = buffer.split('\n');
        buffer = done ? '' : lines.pop()!;
        for (const line of lines) if (line.trim()) accept(JSON.parse(line));
        if (done) break;
      }
      if (!state.result) throw Error('生成连接已中断');
    }
    // Defer dispatch across React's development mount check.
    const timer = setTimeout(
      () =>
        void run()
          .catch((err) => {
            state.error = err.message;
          })
          .finally(() => {
            if (!abort.signal.aborted) {
              paint();
              finish.current();
            }
          }),
      0,
    );
    return () => {
      clearTimeout(timer);
      abort.abort();
      cancelAnimationFrame(frame);
    };
  }, [prompt]);
  const done = !!view.result || !!view.error;
  return (
    <section
      aria-label="PPT 生成过程"
      className="my-4 space-y-3 text-sm leading-relaxed"
    >
      {view.plan && (
        <p className="whitespace-pre-line opacity-75">{view.plan}</p>
      )}
      {view.outline && <p className="whitespace-pre-line">{view.outline}</p>}
      <div className="divide-y divide-current/10">
        {view.pages.map(({ index, title, purpose, specialist }) => (
          <section key={index} className="py-4">
            <h3 className="flex items-center gap-3 font-semibold text-base">
              <span className="font-mono text-xs opacity-60">
                {String(index).padStart(2, '0')}
              </span>
              <span className="flex-1">{title}</span>
              {specialist && !done && (
                <small className="text-xs font-normal opacity-60">
                  {roles[specialist]}
                </small>
              )}
              {done && view.result ? (
                <Check size={15} />
              ) : view.received[index] ? (
                <small className="font-normal opacity-60">
                  {view.received[index]} 字符
                </small>
              ) : null}
            </h3>
            <p className="mt-2 whitespace-pre-line leading-7">
              {view.drafts[index] || purpose}
            </p>
            {view.challenges?.[index] && (
              <div className="mt-2 border-l-2 border-orange-400/40 pl-3 text-xs leading-6 whitespace-pre-line opacity-80">
                <strong>RWKV · 独立推演草稿</strong>
                {view.challenges[index]}
              </div>
            )}
            {view.charts?.[index] && (
              <figure className="my-4">
                <img
                  className="mx-auto w-full max-w-[560px] rounded-xl"
                  width={560}
                  height={380}
                  alt={title + ' · ' + view.charts[index].caption}
                  src={view.charts[index].src}
                />
                <figcaption className="mt-1 text-center text-xs opacity-70">
                  {view.charts[index].caption}
                </figcaption>
              </figure>
            )}
            {view.notes?.[index] && (
              <p className="mt-2 leading-7 opacity-75">
                讲稿　{view.notes[index]}
              </p>
            )}
          </section>
        ))}
      </div>
      {view.review && (
        <div className="border-t border-current/10 pt-4">
          <strong>DeepSeek 校对稿</strong>
          <p className="whitespace-pre-line leading-7">{view.review}</p>
        </div>
      )}
      <div
        className="flex flex-wrap items-center gap-2 font-medium"
        role="status"
      >
        {done ? (
          <Slides size={17} />
        ) : (
          <LoaderCircle size={16} className="animate-spin" />
        )}
        {view.result ? (
          <span>
            {view.pages.length} 页 · {Object.keys(view.charts || {}).length}{' '}
            张图表
            {view.points && Object.values(view.points).some(Boolean)
              ? ' · ' +
                Object.values(view.points).reduce((a, b) => a + b, 0) +
                ' 个数据点'
              : ''}
          </span>
        ) : (
          view.requests > 0 && (
            <span>
              RWKV 并发 · {view.tasks || 0} 个初稿任务 ·{' '}
              {view.received.filter(Boolean).length}/{view.pages.length}{' '}
              页已响应
            </span>
          )
        )}
        {!!view.checked && (
          <span className="text-xs opacity-75">
            独立推演 {view.accepted || 0}/{view.checked} 通过初筛
          </span>
        )}
        <span className="opacity-70">{view.error || view.stage}</span>
      </div>
      {view.extra &&
        Object.entries(view.extra).map(([n, content]) => (
          <p key={n} className="whitespace-pre-line">
            第 {n} 页补充案例　{content}
          </p>
        ))}
      {view.chartReview && <p className="opacity-75">{view.chartReview}</p>}
      {view.warning && <p className="opacity-75">{view.warning}</p>}
      {view.result && (
        <div className="flex gap-5 font-medium underline-offset-4">
          {view.result.pptxUrl && (
            <a download href={view.result.pptxUrl} className="underline">
              下载 PPTX
            </a>
          )}
          <a href={view.result.previewUrl} target="_blank" rel="noreferrer">
            预览
          </a>
          {view.result.pdfUrl && (
            <a download href={view.result.pdfUrl}>
              PDF
            </a>
          )}
        </div>
      )}
    </section>
  );
}
