你是幻灯片版面修复专家。下面这一页的 HTML 没有通过浏览器 QA，请修复后重新输出完整的 body 内部 HTML 片段（不要 <html>、<head>、<body>，不要 markdown 代码块，不要解释）。

当前 HTML：
{{CURRENT_HTML}}

QA 失败原因：
{{QA_FAILURE}}

页面规划（参考）：
{{PAGE_PLANNING_JSON}}

修复规则：
1. 只修复 QA 指出的问题，尽量少改其他设计；输出总长度控制在 4500 字符以内，每个内容块只出现一次。
2. 内容溢出 OVERFLOW/SAFE-AREA/DIM：减少 padding 与 gap，缩短文字，把卡片改成两列或减少到最多 4 个，确保所有元素在 16..1264 x 16..704 安全区内，主内容底部不超过 690px。
3. 元素重叠 OVERLAP：主内容不要用 absolute 定位，改用 flex/grid 流式布局，增加间距。
4. 空白过多 BLANK/BLANK-PIXEL：补充规划中的内容块，放大标题与卡片，并加入较大的视觉元素（圆形、色块、强调线、大号数字、简易示意图）；封面和结尾页也必须有明显视觉主体，不能让超过 90% 的画面是纯背景色。
5. 文字疑似竖排 VERTICAL-TEXT：给文字容器设置合理的 width 与 white-space: normal，避免逐字换行。
6. 对比度不足 LOW-CONTRAST：文字统一改用 var(--text)，强调元素用 var(--accent)，禁止十六进制颜色与颜色名。
7. 保持 1280x720、正文字号 >= 18px，不引入外部资源与 JavaScript。
