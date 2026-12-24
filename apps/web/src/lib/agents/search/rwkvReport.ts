export function topicName(query: string) {
  const topic = query
    .replace(/\bsite:\S+/gi, '')
    .replace(
      /^\s*(?:请你|请)?(?:帮我)?(?:分析一下|分析|研究一下|研究|对比一下|对比|介绍一下|介绍|解释一下|解释|撰写一份关于|生成一份关于)?/,
      '',
    )
    .split(/[？?！!。\n；;]/)[0]
    .replace(/(?:的)?(?:详细版|完整版|升级版|优化版|最终版|增强版)$/, '')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return Array.from(topic || '研究报告')
    .slice(0, 48)
    .join('')
    .replace(/[，、：\s]+$/, '');
}

// Derive the reading guide from vetted paragraphs only. Do not ask a second
// writer to infer a new conclusion from unrelated snippets.
export function chapterLead(answer: string) {
  if (!answer || answer.startsWith('本节未能')) return '';
  const sentences = answer.split(/(?<=[。！？])/u);
  return (
    sentences
      .map((x) => x.trim())
      .find(
        (s) =>
          s.length >= 10 &&
          s.length <= 155 &&
          !/[？?]$/.test(s) &&
          !/^原文摘录/.test(s),
      ) || ''
  );
}

export function reportCounts(
  research: { answer: string; evidence: { source: number }[] }[],
) {
  const analyzed = research.filter(
    (r) => r.answer && !r.answer.startsWith('本节未能') && r.evidence.length,
  );
  return {
    analyzed: analyzed.length,
    missing: research.length - analyzed.length,
    sources: new Set(research.flatMap((r) => r.evidence.map((e) => e.source)))
      .size,
  };
}

export function anchorExcerpt(text: string) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => line && !/^(相关报告|广告|相关阅读|推荐阅读)[：:]/.test(line),
    )
    .join('\n');
}

export function focusChapter(
  text: string,
  question: string,
  answered: string[],
) {
  const key = (s: string) => s.replace(/^它/, '').replace(/[，。？?\s]/g, '');
  const others = answered
    .map(key)
    .filter((q) => q.length >= 7 && !key(question).includes(q));
  return (
    text
      .split(/(?<=[。！？])/u)
      .filter(
        (sentence) =>
          !(
            /原文未提供|尚缺该项材料/.test(sentence) &&
            others.some((q) => key(sentence).includes(q))
          ),
      )
      .join('')
      .trim() || text
  );
}
