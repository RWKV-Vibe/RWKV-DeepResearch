// Resolve an elided left-hand subject only when the question names a
// comparison dimension. Leave ambiguous or statistical prompts alone.
export function comparisonFocus(first: string, question: string) {
  const match = question.match(
    /^(.{0,20}?)(?:与|和|跟)(.{2,24}?)的(.{2,14}?)(?:有何|有什么|有哪|有什|在哪|如何|有何种)?(?:差异|不同|区别|区别之处|区别是什么|异同)[？?]?$/u,
  );
  if (!match) return;
  const left = (
    match[1] || first.split(/为什么|为何|如何|是什么|何时|在哪|有何|的/)[0]
  )
    .replace(/^(?:请|比较|对比|介绍)/, '')
    .trim();
  const right = match[2].trim(),
    axis = match[3].replace(/^在/, '').replace(/方面$/, '');
  if (left.length < 2 || left.length > 20 || left === right || !axis) return;
  return { subjects: [left, right], axis };
}

export function originalWindows(text: string) {
  const parts = [
    ...text.matchAll(/\S[\s\S]*?(?:[.!?](?=\s+[A-Z0-9"']|\s*$)|\n\s*\n|$)/g),
  ];
  const result: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const start = parts[i].index!;
    let end = start + parts[i][0].length;
    for (let j = i + 1; j < parts.length && end - start < 250; j++) {
      const stop = parts[j].index! + parts[j][0].length;
      if (stop - start > 480 || /\n\s*\n/.test(text.slice(start, stop))) break;
      end = stop;
    }
    const s = text.slice(start, end).trim();
    if (
      s.length >= 35 &&
      s.length <= 480 &&
      /[.!?]$/.test(s) &&
      !/^(?:[\]#]|\d+[.]\s)/.test(s)
    )
      result.push(s);
  }
  return result;
}

// Generated phrases are retrieval keys only. Never write them to the evidence.
export function facetRows<T extends { source: number; text: string }>(
  rows: T[],
  terms: string[],
  english: boolean,
) {
  const clean = (s: string) =>
    s
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\b([a-z]{4,})s\b/g, '$1');
  const normalized = rows.map((r) => clean(r.text));
  const selected: T[] = [];
  for (const term of terms) {
    const q = clean(term);
    const words = english
      ? [...new Set(q.match(/[a-z_]{3,}/g) ?? [])].filter(
          (w) =>
            !/^(the|for|and|with|from|this|that|which|into|are|can|when|will|does|how|what|where|then|than|only)$/i.test(
              w,
            ),
        )
      : q.split(' ');
    if (words.length < 2) continue;
    const ranked = rows
      .map((row, i) => {
        const t = normalized[i];
        let score = 0;
        if (english) {
          const hits = words.filter((w) => t.includes(w));
          if (hits.length < 2) return { row, score };
          score =
            hits.length / words.length +
            0.12 *
              words.slice(1).filter((w, k) => t.includes(words[k] + ' ' + w))
                .length;
          if (
            /\b(?:only|must|cannot|until|instead|before|after|whereas|while|first|always|one|unless)\b/.test(
              t,
            )
          )
            score += 0.17;
          if (/table of contents|\b(?:deprecated|copyright)\b/.test(t))
            score *= 0.2;
        } else {
          const [subject, axis] = words;
          if (!t.includes(subject) || /预计|计划|拟于|将于|有望/.test(t))
            return { row, score };
          const pairs = Array.from(axis.slice(1), (_, n) =>
            axis.slice(n, n + 2),
          );
          score =
            pairs.filter((w) => t.includes(w)).length +
            (t.includes(axis) ? 2 : 0);
          if (/地点|位置|区域|地址|场所/.test(axis)) {
            if (
              t.length > 150 ||
              /目标是|如果|假设|可能|假如|会导致|将会|示意图|图像加注/.test(t)
            )
              return { row, score: 0 };
            if (
              /位于|地处|坐落|落在|点就?在|点为|点是|址在|选在|点位|着陆于|降落在/.test(
                t,
              )
            )
              score += 6 + (t.length < 85 ? 3 : 0);
            else if (!t.includes(axis)) return { row, score: 0 };
          }
          if (!score) return { row, score };
          if (/位于|来自|地处|坐落|为|在|采用|属于|分别|达到/.test(t))
            score += 1;
          if (
            /地点|位置|区域|地址|场所/.test(axis) &&
            /位于|坐落|地处|落在|着陆|选址/.test(t)
          )
            score += 3;
        }
        return { row, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const pick = ranked.find(
      ({ row }) =>
        !selected.some(
          (s) => s.text.includes(row.text) || row.text.includes(s.text),
        ),
    );
    if (pick) selected.push(pick.row);
  }
  return selected;
}

// Find direct descriptions of actions and constraints, even when translation
// returned no extra search terms. Keep distinct statements from one manual.
export function manualRows<T extends { source: number; text: string }>(
  rows: T[],
  keywords: string,
  question: string,
  shared: string[] = [],
) {
  const terms = [
    ...new Set(
      keywords
        .toLowerCase()
        .replace(/site:\S+/g, '')
        .match(/[a-z_]{3,}/g) ?? [],
    ),
  ].filter(
    (t) => !['mode', 'the', 'and', 'with', 'for', 'how', 'from'].includes(t),
  );
  const limit = /限制|并发|允许|最多|同时|能否|约束/.test(question);
  const action = /如何|怎样|分别|步骤|过程/.test(question);
  const best = rows
    .map((row) => {
      const text = row.text.replace(/\s+/g, ' ').toLowerCase();
      const hit = terms.filter((t) =>
        new RegExp('\\b' + t + '(?:s|ed|ing|ers?)?\\b').test(text),
      );
      if (
        /^(?:without|however,? if not|which|where|because of|and|or|but|than|that|such as)\s/.test(
          row.text,
        ) ||
        hit.length < 2 ||
        /table of contents|copyright|^overview |^#|http[s]?:|\bversion \d/.test(
          text,
        )
      )
        return { row, score: 0 };
      const unique = hit.filter((t) => !shared.includes(t));
      if (shared.length && !unique.length) return { row, score: 0 };
      const constraint =
        /\b(only (?:a |one |one\b)|at most|at a time|cannot|must|simultaneous|do not block|requires?|unless|no more than)\b/.test(
          text,
        );
      const definition =
        /\b(?:occurs? when|works? by|consists? of|is performed|is preserved|are appended|is appended|is deleted|is written|inverts? this|instead of|before making)\b/.test(
          text,
        );
      let score =
        hit.length +
        (action ? 0 : unique.length * 2) +
        (constraint ? (limit ? 4 : 1) : 0) +
        (definition ? (action ? 5 : 1) : 0);
      if (
        action &&
        /\b(?:occurs? when|works? by)\b/.test(text) &&
        shared.some((key) => text.includes(key)) &&
        !/\b(?:crash|fail(?:s|ure)?|error)\b/.test(text)
      )
        score += 6;
      if (/原因|为什么|为何|导致|影响/.test(question)) {
        if (
          /\b(?:prevents?|blocked|delays?|cannot|unable|inhibits?|stops?|interfere|never|indefinitely)\b/.test(
            text,
          )
        )
          score += 4;
        if (
          /\b(?:long[- ]running|growth|grow|growing|unbounded|without bound|persist|accumulate)\b/.test(
            text,
          )
        )
          score += 5;
        if (
          /\b(?:hence|therefore|causing|resulting|as a result)\b/.test(text) &&
          /\b(?:grow|decrease|increase|without bound|accumulate|exhaust|slow)\b/.test(
            text,
          )
        )
          score += 12;
        if (
          /\b(?:because|therefore|hence|as a result|causes?|so that)\b/.test(
            text,
          )
        )
          score += 1;
      }
      if (/条件|触发|阈值|何时/.test(question)) {
        if (
          /\b(?:when|whenever|threshold|reaches|at least|or more|exceeds|by default)\b/.test(
            text,
          )
        )
          score += 3;
        if (/\b\d{2,}\b/.test(text)) score += 5;
        if (/^by default|\bsize limit\b/.test(text)) score += 3;
        if (
          /\b(?:or more|or less|at least|at most)\b/.test(text) &&
          /\d/.test(text)
        )
          score += 10;
        if (/^(?:or|and|if|for)\b/.test(text)) score *= 0.3;
        if (/\b(?:automatic|automatically|default)\b/.test(text)) score += 3;
      }
      if (
        limit &&
        /\b(?:does not support|not supported|not work|do not work|all .*? must|requires that)\b/.test(
          text,
        )
      )
        score += 5;
      if (limit && /\b(?:because|since|therefore)\b/.test(text)) score += 2;
      if (/^(?:[a-z]|\d+\.)/.test(row.text)) score *= 0.78;
      if (
        limit &&
        /同时|并发|争用/.test(question) &&
        /\b(?:simultaneous|concurrent|at the same time|at a time|do not block)\b/.test(
          text,
        )
      )
        score += 8;
      if (
        /条件|触发|阈值|何时/.test(question) &&
        /\b(?:or more|at least|last|whenever|threshold)\b/.test(text)
      )
        score += 4;
      if (
        /条件|触发|阈值|何时/.test(question) &&
        /\b(?:historical|strategy|testing|older|obsolete)\b/.test(text)
      )
        score *= 0.65;
      if (limit && /\b(?:only one|at most one|at a time)\b/.test(text))
        score += 3;
      if (action && /\b(?:occurs? when|works? by)\b/.test(text)) score += 3;
      if (
        /\b(?:usually|experimental|extension|enhancement|deprecated)\b/.test(
          text,
        )
      )
        score *= 0.55;
      return { row, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  const out: T[] = [];
  for (const { row } of best) {
    if (
      out.some(
        (r) =>
          r.text.includes(row.text) ||
          row.text.includes(r.text) ||
          r.text
            .replace(/\s+/g, ' ')
            .includes(row.text.replace(/\s+/g, ' ').slice(0, 72)),
      )
    )
      continue;
    const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');
    if (
      out.some((prev) =>
        norm(row.text)
          .split(/(?<=\.) /)
          .some((part) => part.length > 65 && norm(prev.text).includes(part)),
      )
    )
      continue;
    out.push(row);
    if (out.length >= 3) break;
  }
  return out;
}

// A fluent translation may silently drop a bound or prohibition.
export function missingConstraint(source: string, translation: string) {
  const rules: [RegExp, RegExp][] = [
    [
      /\b(?:only (?:be )?one|at most one|one .{1,30} at a time)\b/i,
      /(?:只|仅|至多|最多|唯一|单个|单一).{0,15}(?:一|1|单)|唯一|单个|单一/,
    ],
    [
      /\b(?:cannot|must not|does not support|not supported)\b/i,
      /不|无|禁止|未|难以/,
    ],
    [
      /\b(?:at least|or more)\b/i,
      /至少|不低于|不少于|达到|以上|更多|大于等于|≥/,
    ],
  ];
  const line = source.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  for (const [original, required] of rules) {
    const sentence = line.find((s) => original.test(s));
    if (sentence && !required.test(translation)) return sentence;
  }
}
