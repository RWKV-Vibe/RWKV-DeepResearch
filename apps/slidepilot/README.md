# SlidePilot（融合版）· AI 演示文稿

本目录是从 [ranxi2001/SlidePilot](https://github.com/ranxi2001/SlidePilot)（MIT，上游对照版本 `d780a5a`）迁入并改造的 AI 演示文稿应用，已经接入本仓库的模型体系：

| 角色 | 模型 | 负责环节 |
| --- | --- | --- |
| **主 Agent** | DeepSeek `deepseek-v41-flash`（`https://api-mi250-3.rwkvos.com/v1`） | 需求解析、叙事大纲、视觉风格锁定、全稿终审、单页人工修订、失败页兜底与终轮修复 |
| **并发 Worker** | RWKV `rwkv7-g1n-13.3b`（沿用仓库 `RWKV_BASE_URL`） | 逐页撰稿、独立推演、按需补写案例、并行读图、特殊页面 HTML 生成和 QA 修复（使用 `/v1/completions` 的 `prompt` 数组批量并发） |

[查看完整操作截图和多系列图表示例](../../README.md#ppt-生成示例)

![RWKV 批量撰写和独立推演的任务进度](../../docs/images/ppt-parallel.png)

## DeepResearch 联网研究

在 `/rwkv?mode=ppt` 中每次生成 PPT 都自动请求联网查证。请勿在联网请求中输入保密信息。联网时检索词可能包含用户输入，模型仍会收到用于生成的材料。

生成服务通过 `SLIDEPILOT_RESEARCH_ORIGIN` 访问 Web 的 `/api/search`，默认使用本机 3000 端口。真实检索失败时会改用主题词和年份重试，再尝试读取相同问题六小时内的原文缓存。缓存位于生成目录旁的 `research-cache`，下次写入时清理过期文件。明确请求联网且仍无资料时停止导出。

DeepResearch 在后台核查，网页摘录与编号保存在生成目录的 `research.json`。生成界面、页面和讲稿不列参考文献。完成时显示图表数和实际数据点数。

## 内容与图表

未指定页数时生成 12 页。每页由 RWKV 撰稿，非封面页另派独立任务推演反例和核验方法。两类任务同时进入批处理，独立推演通过格式和数值检查后才交由主编整合。12 页对应 23 个初稿任务，实际请求数由批量大小决定。

多组数据以句号、分号或换行分隔，例如 `第2页折线图。营收：Q1:21万元，Q2:34万元。第4页环形图。渠道占比：直营:45%，分销:55%。` 环形图只用于非负、合计 100% 的构成数据。缺少数字时可用流程图或关系图。通常为约三分之二的页面配图，显式多组数据可超过这个比例。

### RWKV 读图任务

全稿审校后，每张含至少两个数据点的数值图会分配一个读图任务，按 RWKV 批量配置并行执行。模型选择两个点并提出核验问题。程序校验编号、比较维度和问题中的数字，再从原图取回标签、单位、符号和数值，写入讲稿。多系列图只允许同一系列跨类别，或同一类别跨系列。

生成页通过 `agent.readCharts` 显示任务总数和采用数。超时或校验失败时保留原讲稿，流程图与关系图跳过这个环节。采用数反映格式与数据点校验结果，问题的业务适用性仍需人工判断。

## 工作流程

```
用户需求
  │
  ├─ DeepSeek 主 Agent：requirement.json → DeepResearch 原文筛选 → outline.json → style.json / global.css
  │
  ├─ RWKV 并发 Worker（批量 completions，默认单次提交全部页面）
  │    ├─ 各页并发撰稿，按批次偏移与 choices[].index 回填
  │    └─ DeepSeek 终审后统一排版，特殊页再请求 HTML
  │         └─ 单页失败/无法解析 → DeepSeek 主 Agent 兜底
  │
  ├─ 后处理：颜色统一映射到 CSS 变量、装饰图形限高、超出版面自动 zoom 适配
  ├─ Playwright 浏览器 QA（溢出、安全区、重叠、空白文本）
  ├─ 修复回路：第 1 轮 RWKV 并发批量修复失败页 → 第 2 轮（终轮）DeepSeek 主 Agent 修复
  └─ 组装 preview.html → 导出 deck.pdf / deck.pptx → report.md / manifest.json
```

对话中流式显示计划、大纲和逐页进度，点击标题可查看正文。默认同一阶段最多 512 个提示一次提交，超过上限才拆批。这里统计客户端请求，无法推断推理服务器内部的 GPU 调度。生成流每 10 秒发送空行，避免代理在模型推理期间超时。

关键实现：

- `src/agent/editor.ts` 按每批三页审校研究稿，证据不足或终审失败时每批最多两页复核，仍未通过时停止导出。普通稿每批最多十页。
- `src/renderer/editorial.ts` 负责封面、时间轴、分栏、网格和结尾页。

- `src/llm/client.ts`：DeepSeek 主 Agent 客户端（OpenAI 兼容，JSON 修复重试）。
- `src/llm/rwkv.ts`：RWKV 批量并发客户端。把多个提示放进同一次 `/v1/completions` 请求的 `prompt` 数组，多个批次并行执行；使用 `presence_penalty` / `frequency_penalty` 抑制 13B 模型贪心解码的重复循环。
- `src/agent/orchestrator.ts`：主流程编排，主 Agent 与并发 Worker 的职责切分、兜底与修复回路。
- `src/renderer/html-sanitizer.ts`：把模型输出的十六进制颜色映射到 `var(--bg)/var(--text)/var(--accent)/var(--card-bg)`，限制超大装饰图形与 SVG 尺寸，补齐根容器。
- `src/renderer/autofit.ts`：用 Playwright 测量实际渲染高度，对轻微超出版面的页面做确定性 CSS zoom。
- `src/prompts/templates/*-rwkv.md`：面向 RWKV 的中文页面规划、HTML 生成、修复模板。

## 启动与访问

依赖已包含在根 `pnpm-lock.yaml` 中，首次使用在仓库根目录执行：

```sh
pnpm install
pnpm setup:browser   # 安装 Playwright Chromium（QA / PDF / PPTX 需要）
```

**随主应用一起启动**：`pnpm dev` 会自动在 `http://127.0.0.1:4321/ppt` 启动 SlidePilot，并通过 Next.js 重写把主应用的 `/ppt/*` 反向代理过去。启动后：

- 在首页或 RWKV 研究输入框中选择「PPT」，输入主题和页数。旧入口会自动跳转到研究页，地址为 `http://127.0.0.1:3000/ppt`；
- 局域网访问 `http://<主机IP>:3000/ppt` 即可，无需额外开放 4321 端口；
- 设置 `SLIDEPILOT_DISABLE=1` 可让 `pnpm dev` 不启动 SlidePilot。

**单独运行**：

```sh
pnpm ppt            # 构建并启动 SlidePilot（4321 端口，/ppt 前缀）
pnpm ppt:start      # 只启动已构建产物
pnpm ppt:build      # 只构建
```

## 环境变量（根目录 `.env.local`）

```sh
# DeepSeek 主 Agent
DEEPSEEK_BASE_URL=https://api-mi250-3.rwkvos.com/v1
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_MODEL=deepseek-v41-flash
DEEPSEEK_MAX_TOKENS=4096
DEEPSEEK_HTML_MAX_TOKENS=8192

# RWKV 并发 Worker（与 /rwkv 共用同一组变量）
RWKV_BASE_URL=http://192.168.0.115:8104
RWKV_API_KEY=lan-local
RWKV_MODEL=rwkv7-g1n-13.3b
RWKV_BATCH_SIZE=512            # 单次 /v1/completions 的 prompt 数量
RWKV_BATCH_CONCURRENCY=2     # 同时执行的批次数
RWKV_MAX_TOKENS=3200
RWKV_TIMEOUT_MS=240000
RWKV_PRESENCE_PENALTY=0.4
RWKV_FREQUENCY_PENALTY=0.5

# 服务与数据
SLIDEPILOT_PORT=4321
SLIDEPILOT_BASE_PATH=/ppt
# 默认产物目录：<仓库>/data/slidepilot/runs
# SLIDEPILOT_RUNS_DIR=/abs/path/to/runs
```

未配置 `DEEPSEEK_API_KEY` 时进入 Mock 模式（不调用任何模型）。RWKV 不可用时，逐页任务自动回退为 DeepSeek 主 Agent 串行执行。图片生成工具默认关闭，需要时另行配置 `IMAGE_BASE_URL` / `IMAGE_API_KEY` / `IMAGE_MODEL` 并设置 `IMAGE_AUTO_GENERATE=1`。

## API

所有路径都带 `SLIDEPILOT_BASE_PATH` 前缀（默认 `/ppt`）：

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/ppt/api/status` | 主 Agent、RWKV 并发参数、图片工具与导出能力 |
| POST | `/ppt/api/create` | 生成整份演示，返回 `runId / previewUrl / pdfUrl / pptxUrl / qa` |
| POST | `/ppt/api/create-stream` | 同上，NDJSON 实时进度流（Web UI 使用） |
| POST | `/ppt/api/runs/:runId/slides/:pageIndex/revise` | DeepSeek 主 Agent 单页修订并重新 QA / 导出 |
| GET | `/ppt/api/runs` · `/ppt/api/runs/:runId` | 运行列表与详情（QA、资产、修订记录） |
| POST | `/ppt/api/export/pptx` | 按 runId 重新导出 PPTX |

示例：

```sh
curl -N -X POST http://127.0.0.1:4321/ppt/api/create-stream \
  -H 'Content-Type: application/json' \
  -d '{"prompt":"帮我做一个 6 页 PPT，主题是 AI Agent 的发展趋势","pages":6,"style":"tech-dark","language":"zh-CN"}'
```

## 产物

每次运行写入 `data/slidepilot/runs/<runId>/`：

```
requirement.json / outline.json / style.json / global.css
planning/planning-01.json ...    # 每页内容规划（RWKV 并发产出）
slides/slide-01.html ...         # 每页独立 HTML（1280×720）
preview.html                     # 可键盘翻页的演示预览
deck.pdf / deck.pptx             # PDF 与可编辑 PPTX
qa.json / report.md / manifest.json / metrics.json
```

## 测试

```sh
pnpm --filter @rwkv-deepresearch/slidepilot typecheck
pnpm --filter @rwkv-deepresearch/slidepilot test:offline   # Harness / Mock 管线 / 安全 / 清洗器
pnpm --filter @rwkv-deepresearch/slidepilot test:api       # API、Mock 修订、图片适配器
```

> 注意：SlidePilot 需以 `tsc` 编译后的 `dist/server.js` 运行。直接用 `tsx` 运行会让 esbuild 的 `keepNames` 注入 `__name` 辅助函数，导致 Playwright 的 `page.evaluate` 在页面上下文报 `__name is not defined`，因此 `pnpm ppt` / `scripts/dev.mjs` 都是先编译再启动。

## 已知限制

- PPTX 按浏览器测量结果生成原生文本框、分隔线和椭圆图形。复杂 HTML 样式以网页预览和 PDF 为准。
- RWKV 13.3B 生成的版式偶尔会偏稀疏或需要修复；QA 的 `BLANK-PIXEL` 警告仅作提示，硬失败会触发修复回路。
- 幻灯片中的中文/emoji 图标依赖系统字体，PDF 由 Playwright Chromium 渲染。
