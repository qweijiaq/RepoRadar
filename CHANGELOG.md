# Changelog

本文件记录用户可见的变化。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循语义化版本。

## [Unreleased]

### Added

- **反向依赖发现**（`RADAR_DEPS_INDEX`，默认开）：worker 从维护项目和已收录仓库的
  `package.json` / `pyproject.toml` / `go.mod` / `Cargo.toml` 提取运行依赖写入 `repo_manifests`，
  feed 新增「依赖重合」区块，列出与你维护项目重合 ≥3 个库的仓库并给出「依赖 N 个相同库」证据。
- **共同 star 者**（`RADAR_CO_STAR`，首发默认关）：按曝光驱动抓取 stargazers 样本（默认 500，
  受每日 GitHub 配额 25% 的预算闸门约束），feed 卡片展示「与 M 个你 star 过的仓库共享 K 个
  star 者」（K≥20），仓库详情页新增「找相似（共同 star 者）」实时精算按钮。
- Playwright e2e 新增写流程覆盖（`e2e/write-flows.spec.ts`）：feed 收藏 toggle、
  设置页外观持久化、任务入队后状态在任务中心可见。

### Changed

- `pnpm radar demo-seed` 补齐两个新信号源的演示数据：3 个仓库的项目清单（共享 react / zod /
  next）、25 个共同 star 者（刚好过 20 的门槛），以及 `demo-radar` 的 10 条 `user_stars`（含
  `colinhacks/zod`，让 feed 的 co-star 证据非空），并在重置段成对清理 `repo_stargazers` 与
  `costar.samples.fetched` / `costar.budget` / `costar.deferredUntil`，避免「表空但账本新鲜」。
  `.env.example` 补 `RADAR_DEPS_INDEX`、`RADAR_CO_STAR`、`RADAR_CO_STAR_SAMPLE`、
  `RADAR_CO_STAR_BUDGET_RATIO`；新增 `e2e/discovery-extras.spec.ts` 覆盖依赖重合证据 chip 与
  详情页「找相似」。
- 文档与实现对齐：`.env.example` 补齐 `POSTGRES_PASSWORD`、`GITHUB_API_BASE`、
  `AUTH_DEV_MODE`、`RADAR_MCP_USER`、`RADAR_USER_JOB_CONCURRENCY`、`DISCOVERY_AUTO` 与
  GitHub OAuth 环境变量凭据（并注明 `POSTGRES_PASSWORD` 与 `DATABASE_URL` 必须联动的坑）；
  关注代理页候选池文案修正为与代码一致的「前 140 个」。
- `docs/FEATURES.md` MCP 工具清单补全为实际的 20 个；`docs/DEPLOYMENT.md` 新增安全告警节，
  说明 worker 挂载 `docker.sock` 的宿主机 root 等价风险与沙箱 bridge 网络的边界。
- 任务队列更健壮：多 worker 不再抢占同一任务，超死任务按心跳自动回收重试，同一用户在
  排队/执行中的同类重复任务入队时自动合并复用（去重键 + 唯一索引兜底）；任务终态写入带
  运行凭据校验，迟到结果不会覆盖已回收任务；周期性后台任务的 AI 用量改记入内置系统账号，
  不再挤占最早注册用户的用量记录。
- GitHub 限流更容错：命中 secondary rate limit / `retry-after` 时退避重试并区分凭证错误，
  采集时单个 topic 被限流不再中断整轮，换 token 重试路径打通。

### Fixed

- feed 快照改为单一写入方：Web 不再在 `after()` 里回写快照，只读 worker 周期产出的结果，
  快照 miss 时直接用实时排序渲染；co-star 加成作为「共同 star 者加成（只影响排序）」一行进
  `scoreBreakdown`，卡片分数明细能解释排序原因；`/ops` 新增 co-star 预算日耗、star 样本覆盖
  仓库数与项目清单状态分布，`JOB_KIND_LABEL` 补 `manifest-index` / `star-sample` 中文名。
- 依赖重合区块的每张卡片新增「忽略」按钮（复用 feed 现有 dismiss 动作与 `feed_dismissals`）。
- 沙箱执行依赖升级时严格校验包名与版本号并做 shell 转义，恶意仓库元数据无法再注入构建命令。
- 登录后的重定向只接受站内路径，堵住 `//evil.example` 这类开放重定向；`/api/metrics` 的
  令牌比对改为常数时间，减少计时侧信道。
- 演示只读实例补齐写入口拦截：发现/意图搜索页只读账号直接跳回不再触发模型调用（此前会
  产生用量记录），feed 写操作带来源页返回上下文；收藏/不感兴趣等高延迟按钮提交中禁用防
  重复点击并给出失败提示。
- 导航与交互修复：命令面板补齐全量页面入口，「项目 / 报告」等顶栏高亮与实际路由一致，
  危险操作补确认，任务页运行状态自动刷新恢复正常。
- 浅色主题次要文字对比度实测达到 WCAG AA；`overrides.css` 与组件样式的被遮蔽死规则清除；
  近重复响应式断点合并（720 并入 760，媒体查询档位 7→6）；离线页主题跟随站内明暗设置。
- 非常驻 worker 部署下，任务入队时自动触发限流的僵尸任务回收，崩溃遗留任务不再无限占用
  活跃配额；内置系统账号受保留名守卫，真实 GitHub 登录无法收养或伪冒它。

## [0.1.0] - 2026-12-02

首个发布版本：项目优先的开源雷达 + AI 工作台。以下为 v0.1 全量特性记录。

### Added

- ESLint 10 + typescript-eslint 类型感知规则（`no-floating-promises`、`no-misused-promises`、
  `consistent-type-imports`）和 Prettier 配置，`pnpm lint` 接入 CI 且要求零警告。
- 数据库集成测试（`pnpm test:db`）：覆盖迁移、仓库 upsert/改名、pgvector 写入、搜索过滤和
  任务队列抢占，运行在临时 schema 中，跑完自动清理。
- 根路由的 `error.tsx` / `global-error.tsx` / `not-found.tsx` / `loading.tsx`，页面出错或
  404 时不再落到 Next.js 默认页面。
- CI 增加 `lint` 和 `test:db` 步骤、最小化 `permissions`、并发取消、任务超时，并在 E2E 失败时
  上传 Playwright 报告。
- 独立的 `e2e/tsconfig.json`，E2E 测试纳入类型检查。
- 覆盖率门槛：`pnpm test:coverage` 统计 `packages/core` 的行/语句/函数/分支覆盖率，CI 用它替代
  `pnpm test`，低于基线（45/44/42/34）会失败。
- **接入预演（Integration Dry-Run）**：接入建议上的「试接入」会在 Docker 沙箱里真的加一次依赖并构建，
  生成带 diff、命令和日志的补丁记录（`patch_drafts.kind = 'integration'`），不会改动远端仓库。
- 分享雷达的 OpenGraph 卡片：`/radar/[token]` 会用快照里的登录名、模式和前三个项目生成 1200×630
  的 PNG；快照不存在或数据库不可用时退回通用卡片。
- 错误上报：`instrumentation.ts` 的 `onRequestError` 和浏览器错误边界统一走 `reportError`，
  写结构化日志；配置 `ERROR_WEBHOOK_URL` 后额外转发 JSON，浏览器错误经 `/api/client-errors`
  （10 次/分钟限流）上报。
- SEO 与分享：`/sitemap.xml`、`/robots.txt`、站点和项目页的 OpenGraph 分享卡（`next/og`），
  以及各页面的 `openGraph` / `twitter` 元数据。
- **团队工作区**（迁移 `0019`）：团队、成员和 owner / admin / member / viewer 角色；所有者不可被移除或降级。
- **团队共享资源**：收藏集（`0020`）、关注意图（`0021`）和共享维护项目（`0023`）可以归属团队，
  并按团队角色控制读写；团队维护汇总页展示共享项目的健康、依赖和 Issue/PR 待办。
- **团队维护摘要邮件**（`0025`）：团队所有者/管理员可开启，worker 按 ISO 周去重发送。
- **依赖与安全中心**：`/workbench/dependencies` 聚合维护周报中的依赖版本、风险、安全公告和接入回访。
- **公开验证证据与徽章**：`/evidence/[owner]/[name]` 展示验证状态、命令和耗时；`/api/badge/[owner]/[name]`
  输出可嵌入 README 的 SVG 徽章。
- **公开 RSS / JSON**：`/rss.xml` 输出每日 Top10 RSS，`/api/public/daily` 输出公开 JSON。
- **分享生命周期与访问统计**（`0017` / `0022`）：分享雷达默认 90 天过期、支持撤销，并记录浏览次数。
- **公开收藏集 slug**（`0018`）：公开收藏集使用随机 slug，避免自增 ID 被枚举。
- **通知类别 × 渠道矩阵**：邮件和推送可分别选择 GitHub、版本订阅、AI 工作和系统通知。
- **通知与任务批量操作**：收件箱支持选中/分类批量已读；任务中心支持批量取消和批量重试。
- **Feed 快照版本**（`0024`）：评分或快照结构变化后旧快照自动失效，并支持反馈/偏好变更后重建。
- **配置检查与深度检查**：设置页展示配置清单，管理员可按需运行 `runDoctor`。
- **官网首页**：`/` 现在是公开项目官网，包含产品介绍、能力、工作流、自托管步骤、真实界面截图、建议与公开排期、迭代时间线和 GitHub 入口。
- **推广/演示站模式**（`RADAR_PROMO_MODE=1`）：官网明确标注“推广站 · 只读演示”，普通访客只能进入只读演示，不开放真实 GitHub 登录。
- **外部 Feedback Desk 集成**：官网通过 `FEEDBACK_DESK_URL` / `FEEDBACK_DESK_PROJECT` 读取独立的留言与公开排期服务，并用官网自己的 UI 渲染；建议、同感、处理状态、拒绝原因和公开回复都保存在 Feedback Desk，不进入 RepoRadar 主库。
- **移除主库留言表**（迁移 `0028`）：删除 `site_likes` / `site_comments`，官网不再直接写 RepoRadar 的 Postgres。
- **迭代时间线**：按真实里程碑展示从 2026-10-31 开源到 v0.1.0，以及下一阶段规划。
- **设置页「外观」分区**：跟随系统 / 浅色 / 深色三态主题选择，与顶栏主题切换实时同步，
  选择只保存在当前浏览器。
- **「更多」页（`/more`）**：把低频功能入口收进一页，配合一级导航收敛。

### Changed

- **产品收敛为项目优先**：一级导航改为「今日 / 项目 / 报告 / 更多 / 设置」；项目页置顶维护列表，并为每个项目提供「找候选 / 相似对比 / 维护周报 / 依赖」；今日 feed 优先展示最多 3 件最值得动手的事。
- **首页定位改为项目维护副驾**：从「懂你口味的雷达」改为「给你的项目找到下一块拼图」，强调项目上下文、证据、沙箱验证和决策记录。
- **官网替换原首页**：`(app)/page.tsx` 移到 `(public)/page.tsx`，登录用户访问 `/` 时不再强制跳转 `/feed`，
  可以查看路线图、时间线和留言；顶部保留「进入雷达」入口。
- **官网截图支持点击放大**：截图区改为大图 + 灯箱查看，第一张全宽展示；小图右下角显示「点击放大」提示。
- **官网性能优化**：截图改为 WebP 并拆分预览图/原图，首屏图片从约 1.58MB 降到约 150KB；Feedback Desk 改为滚动到附近再请求；根级 loading 移到 `(app)`，公开页不再被「加载中」占位卡住。
- **建议与排期改为外部服务**：官网不再自建留言、点赞和排期后台，改为嵌入 Feedback Desk 的公开页；维护者在 Feedback Desk 后台处理状态和回复。
- **UI 收口**：统一面板、卡片和列表行间距；设置页顶部导航改为 12px 圆角并支持桌面端换行；
  团队角色、关注归属和收藏集归属改用自定义 `UiSelect`；原生输入框、数字框和复选框统一视觉状态。
- 设置页和主要工作台页面的一次性提示改为 `QueryToast`，显示后清理 URL 查询参数。
- 删除未被页面引用的旧同步 AI action（`compare/actions.ts`、`issue-plan/actions.ts`、
  `maintain/actions.ts` 以及 `app/actions.ts` 中的旧函数），统一走后台任务队列。
- 顶部导航移除重复的“榜单”入口，每日榜仍可从趋势页进入；工作台移除独立“贡献”tab，
  入口放到维护周报页。
- TypeScript 7 与工具链采用官方推荐的并行别名：`typescript` 指向 `@typescript/typescript6`
  提供 Compiler API，`@typescript/native` 指向 `typescript@7` 提供 `tsc`。
- `tsconfig.json` 纳入 `packages/core/eval` 和 `playwright.config.ts`，此前这两处不受类型检查。
- **feed 首屏不再同步调用模型**：隐藏宝石的中文翻译改为「只读缓存 + 响应结束后后台补写」，
  首次看到英文描述时直接展示原文，翻译结果写入 `repo_translations` 表并跨进程复用。
- **`findEnrichedRepos` 重写**：`stars_7d` 的相关子查询改成 CTE + `DISTINCT ON`，去掉每行一次
  的 N+1；传入用户画像向量时由 pgvector 直接计算相似度（`semanticScore`），feed 不再传输
  500×1536 个浮点数。
- 新增迁移 `0005_repo_translations`（翻译缓存）和 `0006_repos_enriched_quality`
  （`repos (quality_score DESC NULLS LAST) WHERE enriched_at IS NOT NULL` 部分索引）。
- **Web 镜像改用 Next.js `standalone` 输出**：实测 1.53 GB → 236 MB，只保留运行产物；
  worker 镜像改为只装生产依赖，不再复制 Next 构建产物，同时补上 `migrate`
  服务需要的 `apps/worker`；`.dockerignore` 显式排除 `.next`，避免把本地构建产物打进上下文。
- feed 的「语言」「已验证」筛选下推到 SQL，先过滤再取候选窗口，避免小语种被全局前 500
  挤出结果。
- **路由按登录态拆成路由组**：`(app)` 承载全部业务页和个性化导航，`(public)` 承载隐私和条款；
  根布局不再读取会话和请求头，`/privacy`、`/terms` 在构建时预渲染为静态页（`○`）。主题脚本
  改为 `public/theme.js`，不再依赖 per-request nonce。
- **后台任务执行器从 Web 拆到 `apps/worker`**：`runner` / `handlers` / worker 入口移入
  `apps/worker/src`，Web 通过 `@repo-radar/worker` 复用 `enqueueJob`；任务凭据、Issue 草稿、
  项目上下文、邮件、推送下沉到 `packages/core`，`apps/web/lib` 保留 re-export 兼容层。
  worker 镜像不再包含 Web 源码，并在同一层删掉 Next 相关包（896 MB → 553 MB）。
- 去掉 `apps/web/lib` 下 7 个 re-export 兼容层（db、job-secret、issue-drafts、project-context、
  issue-generation、mailer、push），Web 直接从 `@repo-radar/core` 导入，减少一层间接。

- **feed 主列表改为预计算快照**：新增 `feed_snapshots` 表，worker 每 30 分钟为有画像的用户重算
  排名（最多 300 条），页面按快照顺序取切片；快照缺失/过期时回退实时排名，并在响应结束后补建。
  「加载更多」不再重新排名整个候选池。

- 试接入/换库生成补丁后会做结构检查，失败时带错误重试一次；重试后 `deepseek-chat` 从 5/6 提升到 6/6。
- 修复分享卡「它能做什么」用主题标签冒充能力点的问题；没有画像时明确提示，并支持页面上补全 3 个画像。
- 榜单默认剔除官方框架和老牌巨无霸，并可切换显示全部；每日榜单持久化（迁移 0016），支持按日期回看。
- 新增 AI 推断主题（迁移 0015）：仓库没有 GitHub topic 时从 README 推断标签，仓库页可单个生成，`radar infer-topics` 可批量补；分享卡会标注来源。
- 分享卡支持一键下载 ZIP：全部 PNG + 文案.txt + README.txt。
- 分享卡改为多图：封面榜单 + Top 10 详情页（定位/能力/适合/上手），支持逐张或全部导出。
- 新增每日榜单 `/daily`：按当前 star 与上一次快照的增量排 Top10，支持复制/导图；worker 每天记录快照，`radar snapshot` 可手动补跑。
- 趋势新增「新库速度榜」（建库以来日均 star），覆盖没有 7 天快照的新库；分享卡同步展示。
- `pnpm radar ingest --repo=owner/name` 支持手动收录；采集新增「近半年新建高星仓库」查询，避免漏掉突破性新库。
- 新增趋势分享卡 `/share/trending`：AI 文案 + 一键复制文字 + 导出 2x PNG 海报（html-to-image）。
- 新增意图搜索 `/discover`：AI 解析需求 + 关键词/向量混合召回 + 重排解释；MCP `find_repos`。
- 新增仓库功能画像（迁移 `0014_repo_profiles`）：README/清单生成定位、能力、适用场景和上手步骤；MCP `explain_repo`。
- 新增趋势简报 `/trends`：7 天增速/topic 动量/新项目 + worker 每 12 小时生成 AI 简报；MCP `get_trends`。
- 真实仓库沙箱验证：`vercel/arg`（API 重建 10 个文件）+ `sindresorhus/meow`，1.6s 生成补丁，
  Docker 中 `npm install` + `npm test` 通过（39 tests）。
- 已把当前部署的默认模型切换为 `deepseek-chat` 并验证：默认配置评测 6/6（36.1s），
  真实 `vercel/arg` 清单的试接入补丁 `git apply` 成功。
- 默认模型决策修订为 `deepseek-chat`（质量打平，速度快约 4.6 倍、输出 token 少约 4.4 倍），
  详见 `docs/MODEL-SELECTION.md`。
- `pnpm eval:ai` 支持多模型对比：按模型汇总通过数/耗时/tokens/成本，并给出推荐（通过数 → 成本 → 耗时）；
  可用 `--prices` 临时覆盖单价。
- `/ops` 新增「AI 成本（近 30 天）」：按模型配置每 1M token 单价，估算输入/输出成本并显示合计。
- e2e 启动前自动清理残留 dev server，并禁止复用旧服务；CI 增加 `next start` 生产冒烟。
- `/ops` 新增「AI 任务质量（近 30 天）」：按任务类型展示成功率、均值/P95 耗时、tokens 和失败原因 Top。
- 新增 `pnpm eval:ai`：用固定场景评测对比/试接入/机械换库的真实输出质量，报告落盘并支持阈值退出。
- docker-compose 新增 `demo` profile（自动 seed）与 `RADAR_DEMO_MODE` 开关；演示账号改为只读，
  写操作统一拦截并显示只读提示。
- 新增 `RADAR_DEMO_MODE=1`：登录页提供「以演示账号进入」，配合 `demo-seed` 可托管只读演示站。
- 换库沙盘的机械模式扩展到 Python / Go / Rust，并支持 requirements.txt、pyproject.toml、
  go.mod、Cargo.toml 的依赖替换；MCP 新增 `generate_swap_trial`。
- 新增 `pnpm radar demo-seed`：写入真实仓库、demo 画像、收藏、订阅和维护项目，方便无 Key 的演示实例。
- 换库沙盘新增「只做机械替换」模式：用 Babel 解析 import/require/re-export，确定性重写模块名，
  不依赖模型；沙箱验证照旧。
- MCP 新增 `generate_integration_preflight` / `generate_comparison` / `get_job_status`，
  agent 可以触发任务并轮询结果（需要 worker 在运行）。
- worker 的代码索引优先用 tree-sitter（wasm）抽取函数/类边界，加载失败时自动退回启发式切块。
- 接入回访的安全公告会先从项目 lockfile 解析真实安装版本，再按精确版本查 OSV；
  解析不到时回退到按包查询。
- 代码索引升级为函数/类级切块（`code_chunks.symbol`，迁移 `0012`）：按导出符号切分，
  检索支持按符号名匹配，接入预演的代码证据会带上 `path#symbol`。
- 接入回访接入 OSV 安全公告（含 `0011_impact_kind`）；代码索引会优先按 `package.json` 的
  `main/module/exports/bin` 选入口文件；贡献雷达的 Issue 列表加 10 分钟缓存并在失败时退回旧数据。
- **AI 功能二批**：接入预演支持目标文件（适配层）、接入后回访（`integration_impacts`）、
  能力差异矩阵、候选仓库代码索引（`code_chunks` + pgvector 检索）、换库沙盘（`/workbench/swap`）、
  贡献雷达（`/workbench/contribute`）和 MCP 决策工具（`pick_library` / `integration_preflight` /
  `similar_diff`）。迁移 0008–0010 已加入。详见 `docs/ROADMAP-AI.md` 与 `docs/HANDOFF.md`。

### Fixed

- **维护列表漏掉私有仓库**：同步 GitHub 画像时改用 `/user/repos?type=owner`，不再使用只返回公开仓库的 `/users/:login/repos`；有 `repo` 授权的用户会把私有维护项目一起带进列表。
- 旧版选型对比报告缺少 `capabilities` / `nextSteps` / `strengths` / `weaknesses` 时页面崩溃；
  `buildComparisonBrief` 和对比页已兼容空字段。
- 旧维护报告的依赖项缺少 `vulnerabilities` 时团队维护汇总页崩溃；聚合时已默认空数组。
- 干净 `.env` 不含 `DATABASE_URL` 时备份/恢复脚本在 `set -e` 下直接退出；已允许回退到
  `docker compose exec postgres`。
- 数据库集成测试的迁移清单未覆盖 `0017–0025`；已补齐并通过。
- E2E 对“干净 demo 账号”有隐式依赖；验收预置数据会污染测试，现已通过验收后清理数据避免误报。
- 设置页 LLM 测试失败时，用于提取 HTTP 状态码的正则里包含真实的退格字符（`\x08`），导致
  `code` 参数永远为空。
- `job-worker` 中两个未使用的导入，以及若干无效赋值（`verify.ts`、`sync.ts`、`cli.ts`）。
- 迁移失败时保留原始错误作为 `cause`，便于排查。
- 任务队列的状态竞争：`finishJob` 只允许完成 `running` 任务、`failJob` 只允许失败
  `queued`/`running` 任务，迟到结果不会再覆盖已回收/已完成的任务；心跳回收阈值从 10 分钟
  调整为 15 分钟，避免和 10 分钟执行超时互相打架。
- 根布局不再在返回 HTML 前等待未读数查询，`UnreadBadge` 改为 Suspense 流式渲染。
- GitHub 管理接口、README 和 latest release 请求补上 10 秒超时；此前 GitHub 变慢时 `/repos`
  的 SSR 可能一直挂到平台超时。E2E 在导航用例前预热 `/repos`，避免开发模式首次编译导致误报。
