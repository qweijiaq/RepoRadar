# RepoRadar 发掘增强设计：反向依赖 + Star 图谱 i2i

**日期**：2026-12-02
**状态**：已与维护者对齐，待审阅
**范围**：两个新发掘信号源 + 详情页"找相似"实时精算

## 1. 背景与目标

当前发掘链路的候选来源单一：GitHub `/search/repositories` 关键词/topic 搜索，受匿名 10 次/分钟限流，且天然偏向已有热度仓库。个性化仅有"品味画像"（topic/language 权重 + README embedding 均值），缺少协同过滤信号。

两个目标：

1. **反向依赖发掘**：以依赖重合度发现候选——"和你的项目共用同一批库的项目"。
2. **Star 图谱 i2i**：以共同 star 者（co-star）发现"和你品味相近的人在看什么"。

**非目标**（v1 明确排除）：

- deps.dev BigQuery 全生态反向依赖（要求每台自托管实例配置 GCP 凭据，违背开箱即用）
- libraries.io 等第三方 dependents 服务（健康度差、限流严）
- 真实 stargazer 全量抓取（只做截断样本 + 详情页主动精算）
- LLM 相似报告与 co-star 的融合（两者 v1 独立并列）

## 2. 关键决策（已对齐）

| # | 决策 | 选择 |
|---|---|---|
| D1 | deps.dev 消费点 | 项目锚定 + 生态锚定双消费点，共享 provider 层 |
| D2 | co-star 数据形态 | 离线预计算为主体 + 详情页"找相似"实时精算（混合） |
| D3 | "找相似"与现有 LLM 相似报告关系 | 独立并列，互不改写 |
| D4 | 反向依赖数据源 | 自建池内依赖索引（不依赖 deps.dev dependents 端点——该端点不存在）；deps.dev 仅用 GetProject（scorecard/许可）作富化信号，provider 接口预留 |
| D5 | stargazer 抓取策略 | 曝光驱动分层回填；每日预算 = GitHub 限额 × 25%；每仓库样本上限 500（均 env 可调）；冷启动诚实标注"数据积累中" |

## 3. 架构

```
新数据层（worker 调度，复用 ai_jobs 队列）
  deps-index.ts   池内 manifest 抓取与解析；repo→deps 正向表；deps→repos 反查
  co-star.ts      stargazer 样本抓取；co-star 交集查询；缓存管理
  co-star-job.ts  曝光事件消费 → 抓取排队 → 预算记账

消费点
  功能 1：项目锚定（user_projects 依赖 → 重合候选 → 个人 feed）
          生态锚定（池内依赖高频聚类 → hidden gems 注入）
  功能 2：feed 排序信号（co-star 加成，仅证据项）
          详情页「找相似」按钮（实时精算，用户主动触发）
```

模块边界：UI 只消费 core 导出的查询函数；core 模块不 import web/worker。`deps-index.ts` 与 `co-star.ts` 的解析/排序逻辑为纯函数，可单测。

## 4. 数据模型（迁移 0031）

```sql
-- 池内 manifest 依赖索引
CREATE TABLE repo_manifests (
  repo_full_name TEXT PRIMARY KEY,
  content_hash   TEXT NOT NULL,          -- 抓到的 manifest 文件内容合并后的 hash（去重/过期判断）
  deps           TEXT[] NOT NULL DEFAULT '{}',  -- 统一 key：ecosystem:name
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status         TEXT NOT NULL           -- 'ok' | 'no-manifest' | 'failed'
);
CREATE INDEX repo_manifests_deps_gin ON repo_manifests USING GIN (deps);

-- stargazer 截断样本
CREATE TABLE repo_stargazers (
  repo_full_name  TEXT NOT NULL,
  stargazer_login TEXT NOT NULL,
  starred_at      TIMESTAMPTZ,
  PRIMARY KEY (repo_full_name, stargazer_login)
);
CREATE INDEX repo_stargazers_login ON repo_stargazers (stargazer_login);

-- 相似度缓存（双向规范排序去重）
CREATE TABLE co_star_cache (
  repo_a          TEXT NOT NULL,   -- lexicographically smaller
  repo_b          TEXT NOT NULL,   -- lexicographically larger
  shared_count    INT NOT NULL,
  sample_pairs    INT NOT NULL,
  computed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (repo_a, repo_b)
);
```

迁移幂等可重放；GIN 索引使 `deps && ARRAY[...]` 不扫表。

## 5. 数据流与调度

### 5.1 功能 1：manifest 索引

1. 挂接现有富化链路：enrich 成功 → 入 manifest 抓取（无独立爬虫）；content_hash 去重，14 天 TTL 重抓。
2. 抓取：GitHub contents API 查 package.json / pyproject.toml / go.mod / Cargo.toml，每仓库 ≤4 请求；全 404 记 `no-manifest` 终态。
3. 解析：提取运行依赖（devDependencies 默认排除），产 `ecosystem:name` 列表（npm/pypi/go/cargo）。
4. 查询：
   - `findCoDependencyCandidates(projectDeps)`：`deps && ARRAY[seed]` 反查池内仓库，按重合数 DESC，过滤已 dismiss/订阅/已曝光状态。
   - 项目锚定：seed 来自 user_projects 的 lockfile/依赖清单，产出进个人 feed，证据文案"依赖 N 个相同库"。
   - 生态锚定：池内出现 ≥5 次的包做聚类，产出仓库组注入 hidden gems 候选。
5. deps.dev GetProject 可选富化：scorecard 总分与许可字段入库，作为候选卡片的补充证据。

### 5.2 功能 2：co-star

1. 曝光事件：feed 渲染/详情页访问写曝光（内存节流 + 落表去重）；worker 挑"无样本或过期 >14 天"仓库入抓取队列。
2. 抓取：`/repos/{owner}/{repo}/stargazers?per_page=100&page=N`，取最近 500 个；每仓库 ≤5 请求；并入每日预算账（限额 × 25%，超限次日恢复）。
3. 相似度：`coStarCandidates(userStarred, candidates)` = SQL 交集分组计数；结果写 co_star_cache（TTL 24h）；共同样本 <20 不展示。
4. feed 加成：personalize.ts 增加独立 co-star 权重项（只加证据，不改基础分；无数据权重 0）。
5. 详情页「找相似」：实时全量分页（上限 3000 人或 30 请求），与缓存合并；按钮三态：排队中 / 计算中 / 结果+证据。

### 5.3 调度与失败

- 全部走现有 ai_jobs：新 kind `manifest-index`、`star-sample`、`co-star-scan`；自动获得 run_token/重试/取消/配额语义；曝光驱动任务优先级低于用户显式任务。
- GitHub 403 → 复用 `GithubRateLimitError` 退避；manifest 解析失败 3 次后放弃；任何一步失败不阻断 feed 渲染。

## 6. UI 触点

- feed 卡片证据徽标：`依赖 N 个相同库`（功能 1）/`与 M 个你 star 过的仓库共享 K 个 star 者`（功能 2，K≥20 才展示）。
- 仓库详情页：「找相似（共同 star 者）」按钮，与现有 LLM 相似报告并列，不改写现有报告。
- 冷启动：无数据时显示"数据积累中"，不渲染空列表。

## 7. 测试与验收

**测试**

- 单测（mock）：4 生态 manifest 解析（monorepo/锁定文件/畸形文件）、stargazer 分页终止、403 退避路径、预算记账（跨日重置/超限暂停）、曝光去重节流、co-star 交集排序。
- 集成（真库独立 schema）：0031 幂等重放、`findCoDependencyCandidates` 重合排序与过滤、co_star_cache TTL、GIN 索引 EXPLAIN 命中。
- e2e（demo-seed 补 manifest/star 数据）：feed 证据徽标出现；详情页「找相似」全态。

**验收标准**

1. 绑定项目与池内仓库依赖重合 ≥3 时，feed 出现候选且证据数字与库内一致；
2. 共同 star 者 ≥20 才展示 i2i 证据，不足时诚实降级；
3. 任意 24h stargazer 请求 ≤ 当日预算 25%（日志可查）；
4. 冷启动无样本时 feed 正常渲染、无空态/报错；
5. 新任务 kind 在任务页可见可取消，遵守 run_token/重试语义。

## 8. 发布

- env 开关：`RADAR_DEPS_INDEX`（默认开）、`RADAR_CO_STAR`（首发默认关，demo 站先开，观察一周调度/限流后默认开）。
- 功能 1 先行发布（不依赖新外部抓取），功能 2 随后。
- 观测：预算使用、样本覆盖、i2i 展示率进 `/ops` 指标区。
- CHANGELOG 与 FEATURES/ROADMAP 同步更新；新增 env 进 .env.example 与 DEPLOYMENT。

## 9. 开放问题（实现前可再确认，不阻塞设计）

- co-star 权重对用户是否提供关闭开关（隐私观感）→ 倾向 v1 不做开关，仅文档说明。
- GraphQL stargazers 优化（一页 100、字段更省）→ v2 再评估。
- 生态锚定的聚类阈值（≥5 次）可先用常量，观察后再调。
