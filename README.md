# RWKV Deep Research

基于 RWKV-7 G1n 13.3B 的深度研究工具。自动拆解复杂问题，并发检索网页，批量分析原文证据，生成带引用的中文研究报告，支持导出 PDF 和 Markdown。

[部署指南](#部署指南) · [研究示例](#研究示例) · [常见问题](#常见问题) · [RWKV 接口与复测](docs/rwkv.md)

![RWKV 将新能源汽车问题拆成产销、新车占比和保有量三个问题，展示并发检索和网页读取进度](docs/images/rwkv-research.png)

## 研究流程

| 环节 | 系统怎么做 | 你能检查什么 |
| --- | --- | --- |
| 拆解问题 | 识别问题中需要分别回答的部分，为每个子问题准备检索词 | 时间范围、比较对象和关键条件是否遗漏 |
| 并发检索 | 通过 SearXNG 并行搜索多组关键词，读取候选网页并筛选正文 | 哪些页面读取成功，哪些来源需要补查 |
| 批量分析 | 用 RWKV 从不同网页中选择证据，再结合证据生成分项分析与综合结论 | 引用原句能否支持判断，数字的统计口径是否一致 |
| 导出报告 | 将正文、表格与参考来源排成 PDF，也可保留 Markdown 继续编辑 | 交付前逐条打开关键出处，复核推断和例外 |

这里有两层并发。搜索阶段可以同时查多个方向。模型阶段使用 **RWKV-7 G1n 13.3B**（`rwkv7-g1n-13.3b`），把多个独立任务放进同一次 `/v1/completions` 请求的 `prompt` 数组，再按 `choices[].index` 把结果对应回原问题。这样可以减少逐题请求的往返等待。实际耗时也受搜索引擎、网页响应和模型负载影响。

## 部署指南

以下命令在仓库根目录执行，适用于 macOS 或 Linux 终端。首次部署先下载源码，已有源码可直接从配置开始。

```sh
git clone https://github.com/RWKV-Vibe/RWKV-DeepResearch.git
cd RWKV-DeepResearch
```

### 配置密钥

```sh
cp -n .env.example .env.local
```

打开根目录的 `.env.local`，将 `RWKV_API_KEY=` 右侧填为自己的密钥，省略 `Bearer ` 前缀。首次使用内置搜索时保留 `SEARXNG_API_URL=` 为空。升级时请对照 [.env.example](.env.example) 更新配置。密钥统一使用 `RWKV_API_KEY`，端口使用 `RWKV_PORT`，超时与追踪配置统一使用 `RWKV_` 前缀。

- **独立研究页 `/rwkv`** 只需 RWKV 密钥和可用的 SearXNG，无需配置 OpenAI 或购买搜索 API。问题与候选原文会发送给 RWKV 服务，检索词会经 SearXNG 发给搜索引擎。请避免输入敏感信息。
- **主应用 `/`** 支持聊天、附件和长报告，模型配置另见[聊天、附件与长报告](docs/reports.md)。下面的 Compose 配置专用于独立研究页。

### 方式一 · Docker Compose

适合在一台机器上同时运行 Web、SearXNG 和 PDF 导出服务。安装 Docker 和 Compose v2，启动 Docker 后执行以下命令。首次构建需要联网下载系统依赖、搜索服务源码、Chromium 和中文字体。

```sh
docker compose --env-file .env.local -f compose.rwkv.yaml up -d --build
docker compose --env-file .env.local -f compose.rwkv.yaml ps
docker compose --env-file .env.local -f compose.rwkv.yaml logs --tail=80 web
```

打开 [http://127.0.0.1:3000/rwkv](http://127.0.0.1:3000/rwkv)。此配置从当前源码构建镜像，密钥在容器启动时注入。

- **换端口**　在 `.env.local` 设置 `RWKV_PORT=3100`，重新执行启动命令，然后访问 `http://127.0.0.1:3100/rwkv`。
- **接入已有搜索服务**　默认使用容器内部的 `http://127.0.0.1:8080`。切换时把 `SEARXNG_API_URL` 设为容器能访问的服务地址，并确认已启用 JSON 输出。容器内的 `127.0.0.1` 指向容器自身。
- **更新与停止**　Compose 使用命名卷 `data` 保存应用数据。升级前先备份数据卷和配置，更新源码后重新执行 `up -d --build`。以下命令停止服务并保留数据卷。

```sh
docker compose --env-file .env.local -f compose.rwkv.yaml down
```

### 方式二 · 本地源码运行

适合修改页面或调试研究流程。准备 Git、Node.js 24 或更高版本。本机安装 SearXNG 还需要 uv，或带 venv 的 Python 3.12 / 3.13。

```sh
npm install --global pnpm@11.14.0
pnpm install --frozen-lockfile
pnpm setup:browser
pnpm setup:search
pnpm dev
```

`pnpm setup:search` 会在 `~/.local/share/rwkv-deepresearch` 安装固定版本的 SearXNG。开发模式会管理本地搜索服务（端口 4000）。已有 SearXNG 时，在 `.env.local` 填写其根地址，例如 `SEARXNG_API_URL=http://127.0.0.1:4080`，跳过 `pnpm setup:search`。Web 默认使用 3000 端口，可用 `pnpm dev --port 3100` 更改。

**源码生产部署**需要独立运行 SearXNG，并在 `.env.local` 明确配置 `SEARXNG_API_URL`。完成依赖和浏览器安装后执行以下命令。

```sh
pnpm build
HOSTNAME=127.0.0.1 PORT=3000 pnpm start
```

**对外提供访问前**，请在反向代理上配置身份验证和 HTTPS，限制请求频率，关闭流式响应缓冲并为长任务留出足够的读取时间。妥善保管 `.env.local`、数据目录和调试记录，避免他人使用你的模型额度或读取研究内容。

## 研究示例

以下截图来自同一次真实研究。打开 [独立研究页](http://127.0.0.1:3000/rwkv)，选择「深入分析」，输入下面的问题。

> 2024 年中国新能源汽车产量和销量分别是多少？新车销量占比是多少？为什么它和年末新能源汽车保有量占比不同？

![在研究页输入问题并选择深入分析](docs/images/rwkv-search.png)

提交后展开页首截图中的「规划研究」，查看拆题、关键词和网页读取进度。这个例子最值得检查的是两个百分比的分母。新车销量占比看全年卖出的新车，年末保有量占比看年底仍登记在册的全部汽车。往年售出的车辆也计入后者，所以两个比例可以相差很大。

![研究报告的执行摘要、产销对比表格和正文引用](docs/images/rwkv-report.png)

点击正文中的引用编号，核对原始页面的年份、地区和单位。展开「检索记录与全部来源」查看检索过程。确认结论后点击「导出 PDF」或「下载 Markdown」。页面内的各次提问彼此独立，刷新或新建研究会清空当前页面，请先保存报告。

![报告末尾的原文入口、参考来源、检索记录和导出按钮](docs/images/rwkv-export.png)

只需要核对一个事实时，可选「快速搜索」，最多读取三个网页。要限定来源，可在问题末尾附加一个域名，例如 `site:sqlite.org`。

## 常见问题

| 现象 | 检查方法 |
| --- | --- |
| 打开后要求配置其他模型 | 直接访问 `/rwkv`。若返回 404，确认当前源码包含研究页面，Docker 使用了 `compose.rwkv.yaml`。 |
| 模型鉴权失败 | 检查根目录 `.env.local` 的密钥值和前后空格。修改后重启开发服务或重新执行 Compose 启动命令。 |
| 检索为空 | 从 Web 服务所在环境访问 SearXNG 的 `/search?q=RWKV&format=json`，检查响应是否为 JSON、`results` 是否有内容以及上游引擎是否超时。 |
| 进度一次性出现 | 直连本机端口对比，检查代理是否缓存了 `/api/search` 的流式响应。 |
| PDF 导出失败或中文缺字 | 源码环境执行 `pnpm setup:browser`。Linux 还需 Chromium 系统依赖和中文字体，例如 Debian 的 `fonts-noto-cjk`。 |

服务启动后，可在装好开发依赖的源码目录运行 PDF 回归测试。默认连接 3000 端口，改端口时在命令前加 `PORT=3100`。

```sh
node apps/web/tests/rwkv-pdf.mjs
```

## 开发文档

- [RWKV 请求示例、命令行导出与浏览器复测](docs/rwkv.md)
- [搜索 API](docs/API/SEARCH.md) · [系统架构](docs/architecture/README.md) · [贡献指南](CONTRIBUTING.md)

项目遵循 [MIT 许可证](LICENSE)。
