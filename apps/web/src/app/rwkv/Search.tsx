'use client';

import { topicName, reportCounts } from '@/lib/agents/search/rwkvReport';
import { pairedMeasures } from '@/lib/agents/search/rwkvScope';
import { downloadFile } from '@/components/MessageActions/downloadFile';
import Link from 'next/link';
import { useCallback, useEffect, useState, useRef } from 'react';
import {
  Presentation as Slides,
  ArrowUpRight,
  Search as Magnifier,
  FileDown,
  LoaderCircle,
  Download,
  Layers,
  Copy,
  Check,
  Square,
  ArrowUp,
  ArrowDown,
  SquarePen,
  Settings2,
  ChevronRight,
} from 'lucide-react';
import styles from './Search.module.css';
import { prompts } from './prompts';
import { useFollowOutput } from '@/components/useFollowOutput';
import Presentation from '@/components/Presentation';
import { Progress } from './Progress';
import {
  readResearch,
  type ResearchStep,
} from '@/lib/agents/search/rwkvStream';
import type { rwkvResearch } from '@/lib/agents/search/rwkvResearch';

type Result = Awaited<ReturnType<typeof rwkvResearch>>;
const muted = 'text-neutral-400';
type Turn = {
  deck?: boolean;
  asked: string;
  steps: ResearchStep[];
  result?: Result;
  seconds: number;
  error: string;
};
function Evidence({ result, index }: { result: Result; index: number }) {
  const row = result.research[index];
  return (
    <div className="space-y-3">
      {row.evidence.map(({ source, text }, i) => {
        const { url, title } = result.sources[source - 1].metadata;
        return (
          <div key={i} className="border-l border-white/15 pl-4">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 text-sm font-medium text-teal-800 hover:underline dark:text-teal-300"
            >
              <span>[{source}]</span>
              <span className="truncate">{title || new URL(url).hostname}</span>
              <ArrowUpRight size={15} className="shrink-0" />
            </a>
            <blockquote className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-neutral-400">
              {text}
            </blockquote>
          </div>
        );
      })}
    </div>
  );
}

export default function Search({
  configured,
  web,
}: {
  configured: boolean;
  web: boolean;
}) {
  const [query, setQuery] = useState('');
  const [steps, setSteps] = useState<ResearchStep[]>([]);
  const [ppt, setPpt] = useState(false);
  const [deck, setDeck] = useState(false);
  useEffect(() => {
    setPpt(new URLSearchParams(location.search).get('mode') === 'ppt');
  }, []);
  const [deep, setDeep] = useState(false);
  const [result, setResult] = useState<Result>();
  const [asked, setAsked] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [history, setHistory] = useState<Turn[]>([]);
  const { feed, follow, away, setAway, bottom } = useFollowOutput(!!asked);
  const [engine, setEngine] = useState('DeepSeek');
  const empty = !asked;
  const suggestions = prompts[ppt ? 'ppt' : deep ? 'deep' : 'quick'];
  const [selected, setSelected] = useState({ topic: '', text: '' });
  const topic = selected.text === query ? selected.topic : query.trim();
  useEffect(() => {
    if (asked && follow.current) bottom();
  }, [asked, history.length]);
  function reset() {
    setHistory([]);
    setDeck(false);
    setAsked('');
    setResult(undefined);
    setSteps([]);
    setQuery('');
    setError('');
    setAway(false);
    follow.current = true;
    input.current?.focus();
  }

  const current = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => () => current.current?.abort(), []);
  const run = useCallback(
    async (value: string, retry = false) => {
      const question = value.trim();
      if (
        !question ||
        current.current ||
        busy ||
        (!ppt && (!configured || !web))
      )
        return;
      if (ppt) {
        if (asked)
          setHistory((old) => [
            ...old,
            { asked, steps, result, seconds, error, deck },
          ]);
        setEngine('DeepSeek');
        setDeck(true);
        setAsked(question);
        setQuery('');
        setBusy(true);
        setError('');
        setResult(undefined);
        setSteps([]);
        follow.current = true;
        return;
      }
      setDeck(false);
      const controller = new AbortController();
      current.current = controller;
      if (asked && !retry && (deck || result || asked !== question))
        setHistory((old) => [
          ...old,
          { asked, steps, result, seconds, error, deck },
        ]);
      follow.current = true;
      setAway(false);
      setQuery('');
      setAsked(question);
      setError('');
      setSteps([]);
      setResult(undefined);

      setBusy(true);
      setSeconds(0);
      const start = performance.now();
      const timer = setInterval(
        () => setSeconds(Math.floor((performance.now() - start) / 1000)),
        1000,
      );
      try {
        const response = await fetch('/api/search', {
          method: 'POST',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: question,
            stream: true,
            deepResearch: deep,
            optimizationMode: deep ? 'quality' : 'speed',
            sources: ['web'],
            chatModel: { providerId: 'rwkv', key: 'rwkv7-g1n-13.3b' },
          }),
        });
        if (!response.ok)
          throw new Error((await response.json()).message || '搜索请求失败');
        const data = await readResearch<Result>(response, (event) => {
          if (controller.signal.aborted) return;
          setSteps((old) => {
            const position = event.id
              ? old.findIndex((s) => s.id === event.id)
              : -1;
            if (event.delta) {
              const draft = {
                ...event,
                detail: (old[position]?.detail || '') + event.delta,
              };
              if (position < 0) return [...old, draft];
              return old.map((s, i) => (i === position ? draft : s));
            }
            if (position < 0) return [...old, event];
            const updated = old.slice();
            updated[position] = event;
            return updated;
          });
        });
        if (!controller.signal.aborted) setResult(data);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error && e.name === 'Error'
              ? e.message
              : '连接失败，请检查网络后重试。',
          );
      } finally {
        clearInterval(timer);
        if (controller.signal.aborted) setQuery((old) => old || question);
        current.current = null;
        setBusy(false);
        setSeconds(Math.round((performance.now() - start) / 1000));
      }
    },
    [
      asked,
      busy,
      ppt,
      deck,
      configured,
      deep,
      error,
      result,
      seconds,
      steps,
      web,
    ],
  );

  const turns = [...history, { asked, steps, result, seconds, error, deck }];
  return (
    <main className={styles.workspace}>
      <header className={styles.header} data-empty={empty}>
        {!empty && (
          <span
            className="mr-auto max-w-[65%] truncate text-sm font-semibold"
            title={history[0]?.asked || asked}
          >
            {history[0]?.asked || asked}
          </span>
        )}
        {!empty && (
          <button
            aria-label="搜索新问题"
            title="新建研究"
            disabled={busy}
            onClick={reset}
          >
            <SquarePen size={17} />
          </button>
        )}
        <Link href="/?setup=1" aria-label="模型设置" title="模型设置">
          <Settings2 size={18} />
        </Link>
      </header>
      {!empty && (
        <div className={styles.feed} ref={feed}>
          <div className={styles.column}>
            {turns.map((turn, i) => {
              const last = i === history.length;
              const running = last && busy;
              return (
                <div className={styles.turn} key={i}>
                  <div className={styles.bubble}>{turn.asked}</div>
                  {turn.deck ? (
                    <Presentation
                      prompt={turn.asked}
                      onEngine={last ? setEngine : undefined}
                      onFinish={() => {
                        if (last) setBusy(false);
                      }}
                    />
                  ) : (
                    <>
                      <Progress
                        steps={turn.steps}
                        seconds={turn.seconds}
                        busy={running}
                        status={
                          turn.result
                            ? '已完成'
                            : turn.error
                              ? '未完成'
                              : '已停止'
                        }
                      />
                      {turn.result && (
                        <Report result={turn.result} asked={turn.asked} />
                      )}
                      {last && !running && (!turn.result || turn.error) && (
                        <div className="mt-4 text-sm" role="alert">
                          {turn.error || '本次搜索已停止。'}{' '}
                          <button
                            onClick={() => void run(asked, true)}
                            className="text-sky-400"
                          >
                            重试
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div className={styles.dock + (empty ? ' ' + styles.empty : '')}>
        {empty && (
          <h1 className="mb-7 text-center text-[26px] font-semibold tracking-tight sm:text-[30px]">
            {ppt
              ? '今天想做什么演示？'
              : deep
                ? '想深入分析什么？'
                : '今天想研究什么？'}
          </h1>
        )}
        <form
          className={styles.composer}
          onSubmit={(e) => {
            e.preventDefault();
            void run(query);
          }}
        >
          <div className="flex items-start gap-1">
            {' '}
            <textarea
              ref={input}
              rows={2}
              maxLength={2000}
              aria-label="搜索问题"
              value={query}
              placeholder={
                ppt
                  ? '输入主题和页数，例如「AI Agent 入门，8 页」'
                  : empty
                    ? deep
                      ? '输入研究主题，例如「大模型推理成本近三年的变化」'
                      : '输入问题，例如「AI Agent 是什么？」'
                    : busy
                      ? '可以先写下一个问题…'
                      : '提出新问题，开始独立检索'
              }
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void run(query);
                }
              }}
            />
            {away && !empty && (
              <button
                className="rounded-full border border-white/15 bg-neutral-800 p-2 shadow"
                type="button"
                onClick={bottom}
                aria-label="回到最新内容"
              >
                <ArrowDown size={16} />
              </button>
            )}
          </div>{' '}
          <div className={styles.toolbar}>
            {['快速搜索', '深入分析'].map((label, i) => {
              const Icon = i ? Layers : Magnifier;
              return (
                <button
                  type="button"
                  key={label}
                  aria-pressed={!ppt && deep === !!i}
                  disabled={busy}
                  onClick={() => {
                    setPpt(false);
                    setDeep(!!i);
                  }}
                >
                  <Icon size={15} />
                  {label}
                </button>
              );
            })}
            <button
              type="button"
              disabled={busy}
              aria-pressed={ppt}
              onClick={() => setPpt(true)}
            >
              <Slides size={15} />
              PPT
            </button>
            <span className="ml-auto mr-2 text-xs font-medium text-neutral-400 max-sm:invisible max-sm:w-0">
              {busy
                ? deck
                  ? engine
                  : 'RWKV'
                : ppt
                  ? 'DeepSeek + RWKV'
                  : 'RWKV'}
            </span>
            {busy && !deck ? (
              <button
                className={styles.send}
                key="stop"
                type="button"
                onClick={() => current.current?.abort()}
                aria-label="停止"
              >
                <Square size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                key="send"
                className={styles.send}
                type="submit"
                disabled={
                  busy || !query.trim() || (!ppt && (!configured || !web))
                }
                aria-label={ppt ? '生成 PPT' : '开始搜索'}
              >
                <ArrowUp size={19} />
              </button>
            )}
          </div>
        </form>
        {empty && topic.length < 120 && !topic.includes('\n') && (
          <div aria-label="场景提示词" role="group" className={styles.prompts}>
            {suggestions.map(([label, example, template]) => {
              const count = ppt
                ? topic.match(/(?:^|[，,、\s])([0-9]{1,2})\s*页(?:$|[，,、\s])/)
                : null;
              const subject = count
                ? topic.replace(count[0], ' ').trim()
                : topic;
              const text = (
                count ? template.replace(/\d+ 页/, count[1] + ' 页') : template
              ).replace('$', () => subject || example);
              return (
                <button
                  type="button"
                  key={label}
                  title={text}
                  onClick={() => {
                    setSelected({ topic, text });
                    setQuery(text);
                    input.current?.focus();
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {ppt ? null : !configured || !web ? (
          <p className="mt-2 text-center text-xs text-amber-300" role="alert">
            请配置{' '}
            {[!configured && 'RWKV_API_KEY', !web && 'SEARXNG_API_URL']
              .filter(Boolean)
              .join(' 和 ')}{' '}
            并重启 RWKV Deep Research。
          </p>
        ) : (
          <p className="mt-2 text-center text-xs text-neutral-500">
            {empty ? '支持 site: 限定网站 · ' : ''}问题与候选原文会发送至 RWKV
          </p>
        )}
      </div>
    </main>
  );
}

function Report({ result, asked }: { result: Result; asked: string }) {
  const [copied, setCopied] = useState('');
  const [exporting, setExporting] = useState(false);
  const [pdfError, setPdfError] = useState('');
  async function downloadPdf() {
    setExporting(true);
    setPdfError('');
    try {
      const response = await fetch('/api/rwkv-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          asked,
          quick: result.quick,
          summary: result.summary,
          research: result.research.map(({ question, answer, evidence }) => ({
            question,
            answer,
            evidence: evidence.map(({ source, text }) => ({ source, text })),
          })),
          sources: result.sources.map(({ metadata }) => ({
            title: metadata.title || '',
            url: metadata.url,
          })),
        }),
      });
      if (
        !response.ok ||
        !response.headers.get('content-type')?.includes('application/pdf')
      ) {
        setPdfError(
          response.status === 413
            ? '报告过长，请下载 Markdown。'
            : 'PDF 导出失败，请重试或下载 Markdown。',
        );
        return;
      }
      const title = topicName(asked);
      downloadFile(title + '.pdf', await response.blob());
    } catch {
      setPdfError('连接中断，请重试。');
    } finally {
      setExporting(false);
    }
  }
  function download() {
    downloadFile(
      topicName(asked) + '.md',
      new Blob(['# ' + asked + '\n\n' + result.reportMarkdown], {
        type: 'text/markdown;charset=utf-8',
      }),
    );
  }

  const counts = reportCounts(result.research);
  const unique = new Set<number>();
  for (const item of result.research)
    for (const e of item.evidence) unique.add(e.source);
  return (
    <article className="mt-6 space-y-5">
      {!result.quick && (
        <div className="text-sm text-neutral-400">
          {counts.analyzed} 个分问有分析 · 引用 {counts.sources} 个来源
          {counts.missing > 0 && (
            <span className="text-amber-300">
              {' '}
              · {counts.missing} 个分问需补证
            </span>
          )}
        </div>
      )}
      {!result.quick && <h2 className="font-semibold text-lg">执行摘要</h2>}
      {result.summary ? (
        result.summary
          .split(/\n+/)
          .filter((s) => s.trim())
          .map((line, i) => {
            const exact = result.research
              .flatMap((r) => r.evidence)
              .find((e) => e.text.trim() === line.trim());
            const meta = exact && result.sources[exact.source - 1]?.metadata;
            const cite = meta && exact && (
              <sup className="ml-1 whitespace-nowrap">
                <a
                  href={meta.url}
                  target="_blank"
                  rel="noreferrer"
                  title={meta.title}
                >
                  [{exact.source}]
                </a>
              </sup>
            );
            const pair = exact && pairedMeasures(line.trim());
            if (!pair)
              return (
                <p key={i}>
                  {line.trim().replace(/^[”’]/, '')}
                  {cite}
                </p>
              );
            return (
              <div key={i} className="space-y-4">
                <table className="w-full text-left text-sm tabular-nums sm:text-base">
                  <caption className="pb-3 text-left font-semibold">
                    {pair.subject}
                    {cite}
                  </caption>
                  <thead className="text-sm text-neutral-400">
                    <tr>
                      <th className="pb-2 font-normal">指标</th>
                      <th className="pb-2 font-normal">数值</th>
                      <th className="pb-2 font-normal">同比变化</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pair.rows.map((row) => (
                      <tr key={row.label} className="border-t border-white/10">
                        <th scope="row" className="py-2 font-medium">
                          {row.label}
                        </th>
                        <td>{row.value}</td>
                        <td>{row.change}</td>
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
          })
      ) : (
        <p role="status">本次未生成可核验的结论，请查看下方摘录。</p>
      )}
      {result.research.map((item, i) => {
        const answer = item.answer?.trim();
        const repeated =
          answer &&
          result.summary.replace(/\s/g, '').includes(answer.replace(/\s/g, ''));
        return (
          <section key={i}>
            {!result.quick && !repeated && (
              <>
                <h2 className="mb-4 flex gap-3 border-t border-white/10 pt-6 text-lg font-semibold">
                  <span className="mt-1 font-mono text-sm text-neutral-500">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  {item.question}
                </h2>
                {(answer || '未获得可核对的回答。')
                  .split(/\n{2,}/)
                  .map((part, j) => (
                    <p key={j} className="mb-4 whitespace-pre-line">
                      {part}
                    </p>
                  ))}
                <div className="flex flex-wrap gap-2">
                  {[...new Set(item.evidence.map((e) => e.source))].map((n) => {
                    const meta = result.sources[n - 1].metadata;
                    return (
                      <a
                        key={n}
                        className="text-xs"
                        title={meta.title}
                        href={meta.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        [{n}] {new URL(meta.url).hostname}
                      </a>
                    );
                  })}
                </div>
              </>
            )}
            {item.evidence.length > 0 && (
              <details className="group mt-2">
                <summary className="flex list-none items-start gap-2 text-sm leading-6 text-neutral-400 hover:text-white">
                  <ChevronRight
                    className="mt-1 shrink-0 group-open:rotate-90"
                    size={15}
                  />
                  {repeated ? item.question : '查看引用原文'} ·{' '}
                  {item.evidence.length} 条
                </summary>
                <div className="mt-3">
                  <Evidence result={result} index={i} />
                </div>
              </details>
            )}
          </section>
        );
      })}
      {unique.size > 0 && (
        <>
          <h2 className="border-t border-white/10 pt-5 font-semibold">
            参考来源
          </h2>
          <ul className="space-y-1 text-sm">
            {[...unique].map((n) => {
              const { url, title } = result.sources[n - 1].metadata;
              return (
                <li key={n}>
                  <a href={url} target="_blank" rel="noreferrer">
                    [{n}] {title || new URL(url).hostname}{' '}
                    <ArrowUpRight className="inline" size={13} />
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <details className={'text-sm ' + muted}>
        <summary className="cursor-pointer">检索记录与全部来源</summary>
        <p className="mt-3">每批问题数与耗时</p>
        {result.batches.map((b, index) => (
          <p key={b.stage + index} className="mt-1">
            {
              (
                {
                  plan: '拆题',
                  select: '选证',
                  conditions: '条件核查',
                  terms: '技术检索词',
                  revise: '补写',
                  gaps: '查漏',
                  expand: '补充证据',
                  review: '逐段复核',
                  analyze: '分析条件与影响',
                  synthesis: '综合判断',
                  write: '撰写',
                } as Record<string, string>
              )[b.stage]
            }{' '}
            · {b.size} 题 · {(b.durationMs / 1000).toFixed(1)} 秒
          </p>
        ))}
        {result.research.map((r, i) => (
          <p key={i} className="mt-2">
            {'queries' in r ? r.queries.join(' · ') : r.search}
          </p>
        ))}
        {result.sources.map(({ metadata: m }, i) => (
          <a
            key={i}
            href={m.url}
            target="_blank"
            rel="noreferrer"
            className="mt-3 block hover:underline"
          >
            [{i + 1}] {m.title} · {new URL(m.url).hostname}
          </a>
        ))}
      </details>

      {pdfError && (
        <p role="alert" className="text-sm text-amber-300">
          {pdfError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4 text-xs text-neutral-400">
        <button
          disabled={exporting}
          aria-busy={exporting}
          onClick={downloadPdf}
          className="flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-sm text-neutral-100 hover:bg-white/10 disabled:opacity-60"
        >
          {exporting ? (
            <LoaderCircle size={16} className="animate-spin" />
          ) : (
            <FileDown size={16} />
          )}
          {exporting ? '正在生成 PDF…' : '导出 PDF'}
        </button>
        <button
          className="flex items-center gap-1 hover:text-white"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(result.reportMarkdown);
              setCopied('已复制');
            } catch {
              setCopied('复制失败，请下载');
            }
          }}
        >
          {copied === '已复制' ? <Check size={15} /> : <Copy size={15} />}
          {copied || '复制'}
        </button>
        <button
          className="flex items-center gap-1 hover:text-white"
          onClick={download}
        >
          <Download size={15} />
          下载 Markdown
        </button>
        <span>
          {result.quick ? '快速搜索' : '深入分析'} · 读取{' '}
          {result.sources.length} 页
        </span>
      </div>
    </article>
  );
}
