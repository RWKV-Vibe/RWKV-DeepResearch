'use client';
import {
  ChevronRight,
  Globe,
  LoaderCircle,
  BookOpen,
  ListChecks,
  FileSearch,
  Check,
  CircleAlert,
} from 'lucide-react';
import type { ResearchStep } from '@/lib/agents/search/rwkvStream';

export function Progress({
  steps,
  busy,
  status,
  seconds,
}: {
  steps: ResearchStep[];
  busy: boolean;
  status: string;
  seconds: number;
}) {
  const groups: { name: string; items: ResearchStep[] }[] = [];
  const drafts = steps.filter((s) => s.delta);
  for (const step of steps) {
    if (step.delta) continue;
    const name = ['start', 'plan', 'questions', 'terms'].includes(step.stage)
      ? '规划研究'
      : ['search', 'read', 'gaps'].includes(step.stage)
        ? '检索网页'
        : groups.at(-1)?.name === '整理报告' ||
            step.stage === 'write' ||
            step.stage === 'finish'
          ? '整理报告'
          : '核对原文';
    if (groups.at(-1)?.name !== name) groups.push({ name, items: [] });
    groups.at(-1)!.items.push(step);
  }
  return (
    <section aria-label="搜索过程" className="space-y-3 text-sm text-[#aaa]">
      {groups.map(({ name, items }, i) => {
        const Icon =
          {
            规划研究: ListChecks,
            检索网页: Globe,
            核对原文: FileSearch,
            整理报告: BookOpen,
          }[name] || Check;
        const questions = items.find((s) => s.stage === 'questions')?.detail;
        const count = (stage: string) =>
          items.filter((s) => s.stage === stage).length;
        const live = busy && i === groups.length - 1;
        const latest =
          items.findLast((s) => s.state === 'running') ?? items.at(-1)!;
        const urls = new Set(
          items
            .filter((s) => s.stage === 'read' && s.url && s.state !== 'failed')
            .map((s) => s.url),
        );
        return (
          <div key={i}>
            {questions && questions.includes('\n') && (
              <ol className="mb-4 list-decimal space-y-1 pl-5 text-[15px] leading-7 text-[#e6e6e6] marker:text-neutral-500">
                {questions.split('\n').map((q, j) => (
                  <li key={j}>{q}</li>
                ))}
              </ol>
            )}
            <details open={live} className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 hover:text-white">
                <Icon size={15} />
                <span>
                  {name}
                  {count('search')
                    ? ' · ' +
                      items.filter(
                        (s) =>
                          s.stage === 'search' &&
                          s.id &&
                          !s.id.startsWith('scope-retry'),
                      ).length +
                      ' 条查询'
                    : ''}
                  {urls.size ? ' · ' + urls.size + ' 个网页' : ''}
                  {count('evidence')
                    ? ' · ' + count('evidence') + ' 条摘录'
                    : ''}
                </span>
                <ChevronRight size={14} className="group-open:rotate-90" />
              </summary>
              <ol className="my-3 space-y-3 border-l border-white/15 pl-4">
                {items.map((s, j) => (
                  <li
                    key={s.id || j}
                    data-stage={s.stage}
                    className="text-[13px] leading-6"
                  >
                    <div className="flex items-center gap-2 text-neutral-300">
                      {s.state === 'failed' && <CircleAlert size={14} />}
                      {s.title}
                      {s.durationMs != null && (
                        <span className="text-neutral-500">
                          {(s.durationMs / 1000).toFixed(1)} 秒
                        </span>
                      )}
                    </div>
                    {s.url && /^https?:\/\//i.test(s.url) && (
                      <a
                        className="text-sky-400 hover:underline"
                        target="_blank"
                        rel="noreferrer"
                        href={s.url}
                      >
                        {new URL(s.url).hostname}
                      </a>
                    )}
                    {s.detail && (
                      <p className="whitespace-pre-line">{s.detail}</p>
                    )}
                  </li>
                ))}
              </ol>
            </details>
            {live && name === '整理报告' && drafts.length > 0 && (
              <div className="space-y-4 text-[15px] leading-7 text-neutral-200">
                <p className="text-xs text-neutral-400">
                  生成中的草稿 · 待核对
                </p>
                {drafts.map((s) => (
                  <div key={s.id}>
                    <strong>{s.title}</strong>
                    <p className="whitespace-pre-line">{s.detail}</p>
                  </div>
                ))}
              </div>
            )}
            {live && (
              <p role="status" className="mt-4 flex items-center gap-2">
                <LoaderCircle size={14} className="animate-spin" />
                {latest.title}
              </p>
            )}
          </div>
        );
      })}
      <p className="text-xs tabular-nums">
        {busy ? (steps.length ? '研究中' : '正在连接') : status} ·{' '}
        {steps.length} 步 · {seconds} 秒
      </p>
    </section>
  );
}
