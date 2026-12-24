export function researchPlan(query: string, plan: string, site?: string) {
  const clean = (s: string) => s.replace(/\bsite:\S+/gi, '').trim();
  const task = (question: string, terms: string) => ({
    question,
    search: clean(terms).slice(0, 160) + (site ? ' site:' + site : ''),
  });
  const rows = plan.split('\n').flatMap((line) => {
    const [q, k] = line
      .replace(/^\s*(?:\d+[.、)]|[-*])?\s*[|｜]?/, '')
      .split(/[|｜\t]/)
      .map((v) => v.trim());
    return q && k && clean(k) && !/^[-: ]+$|^子问题$/.test(q)
      ? [task(q, k)]
      : [];
  });
  const unique = [...new Map(rows.map((r) => [r.search, r])).values()];
  const numbered = clean(query).split(
    /(?:^|\s)\d{1,2}(?:[、)）]|\.(?!\d))\s*/m,
  );
  const numberedTasks = numbered
    .slice(1)
    .map((s) => s.trim())
    .filter(Boolean);
  const parts =
    numberedTasks.length >= 2
      ? numberedTasks
      : (clean(query)
          .match(/[^？?。！!]+[？?]/g)
          ?.map((s) => s.trim()) ?? []);
  if (parts.length >= 2) {
    const year = clean(query).match(/(?:19|20)\d{2}年/g);
    const prefix = year?.length === 1 ? year[0] + ' ' : '';
    const context =
      numberedTasks.length >= 2 ? numbered[0].trim().slice(0, 45) : '';
    const tasks = [...parts.slice(0, 7), parts.slice(7).join('')]
      .filter(Boolean)
      .map((q, index) => {
        const antecedent =
          index > 0 && /^(它|该|其|与|相比|这)/.test(q)
            ? parts[0]
                .split(/为什么|为何|如何|是什么|在何|何时/)[0]
                .slice(0, 18) + ' '
            : '';
        const terms = q
          .replace(
            /为什么这个[^，？]{0,6}与|为什么|为何|分别|是多少|多少|相差很大|公布的|[？?，、]|的比例/g,
            ' ',
          )
          .replace(/\s+/g, ' ')
          .trim();
        return task(
          q,
          (context ? context + ' ' : '') +
            (prefix && !q.includes(prefix.trim()) ? prefix : '') +
            antecedent +
            (terms.length < 5 && !antecedent ? parts[0] + ' ' + terms : terms),
        );
      });
    return { tasks, method: '按原问题分句' };
  }
  if (unique.length >= 2)
    return { tasks: unique.slice(0, 6), method: '模型规划' };
  const topic = clean(query).slice(0, 120);
  return {
    tasks: [
      task(query, topic),
      task('有哪些独立来源可以核实结论？', topic + ' 原始资料'),
      task('结论有哪些适用条件与局限？', topic + ' 适用范围 局限'),
    ],
    method: '规划格式异常，按原题、来源和适用条件继续深研',
  };
}
