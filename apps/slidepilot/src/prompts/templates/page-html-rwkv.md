你是专业的 HTML/CSS 幻灯片设计师。请为下面这一页 1280x720 的幻灯片生成内容 HTML。只输出 body 内部的 HTML 片段，不要 <!DOCTYPE>、<html>、<head>、<body>，不要 markdown 代码块，不要解释。

页面规划 JSON：
{{PAGE_PLANNING_JSON}}

可用的全局 CSS 变量与类（已由 global.css 提供）：
- 颜色：var(--bg), var(--text), var(--accent), var(--accent-secondary), var(--card-bg), var(--card-border)
- 字体：var(--font-family), var(--title-weight), var(--base-font)
- 类：.card（圆角卡片容器）, .metric-value（大号强调数字）, .metric-label（数字下方说明）, .accent-line（60px 强调短线）, .page-number（自动添加，不要写）

规则：
1. 只输出 HTML 片段，以 <div 开头；总长度控制在 4500 字符以内。
2. 根容器宽度 1280px、高度 720px，使用 padding: 48px 64px 与 flex/grid 布局；所有内容必须落在 1280x720 内，主内容底部不超过 690px，左右不超出 1264px。
3. 布局用内联 style，不要写 <style> 或 <script>。
4. 颜色只能使用 CSS 变量：文字用 var(--text)，强调色/数字用 var(--accent)，卡片背景用 var(--card-bg)，边框用 var(--card-border)；禁止写十六进制颜色（如 #fff、#1a1a2e）、rgb() 或颜色名，以免在深色/浅色主题下对比度不足。
5. 正文字号不小于 18px，h1 不小于 36px；标题不要超过两行。
6. 不使用外部资源、字体、CDN、图片 URL；visual 块用 CSS 图形（圆形、色块、连线、箭头字符、简易 SVG）或卡片表达。
7. 每个内容块、每张卡片只出现一次，禁止重复或循环输出相同内容；卡片最多 4 个，列表最多 5 条。
8. 卡片、文字、标签、图形之间至少留 12px 间距，不得重叠，不得出现滚动条。
9. 封面页与结尾页要居中排布，并加入较大的视觉元素（大号数字/圆形/色块/示意图/强调线），不要让超过 90% 的画面都是纯背景色；内容页标题在上、内容在下。
10. 保持简洁，禁止编造规划之外的数据。
