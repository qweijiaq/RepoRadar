# Docker 部署

仓库自带 `Dockerfile` 和 `docker-compose.yml`，一条 Compose 可以启动 PostgreSQL、数据库迁移、Web 和 worker。

## 前置条件

- Docker Engine 24+ 与 Docker Compose v2
- 至少 4 GB 可用内存（worker 的沙箱构建会用到 Docker）
- 一个域名和 HTTPS 反向代理（公网部署）

## 1. 准备环境变量

```bash
cp .env.example .env
```

至少修改：

```dotenv
AUTH_SECRET=用 openssl rand -base64 32 生成
ADMIN_LOGINS=你的GitHub登录名
SETUP_TOKEN=一段随机的初始化令牌
RADAR_BASE_URL=https://你的域名
```

- `AUTH_SECRET` 必须固定保存；更换后，数据库里已加密的 OAuth Secret、模型 Key、SMTP 密码、GitHub token、VAPID 密钥都会无法解密。
- `ADMIN_LOGINS` 决定谁能修改全局配置。留空时最早注册的用户会成为管理员，但公网部署建议显式设置。
- `SETUP_TOKEN` 用于首次配置 GitHub OAuth；localhost 访问不需要。
- 如果要覆盖页面配置，可以填 `SMTP_URL`、`MAIL_FROM`、`GITHUB_TOKEN`、`LLM_*` 等；不填时以设置页为准。

## 2. 启动

```bash
docker compose up -d --build
```

Compose 会依次：

1. 启动 PostgreSQL，等待健康检查；
2. 运行一次性 `migrate` 服务应用数据库 schema；
3. 启动 Web（默认 `http://localhost:3000`）和 worker。

Web 镜像使用 Next.js 的 `standalone` 输出，只包含运行所需的产物，本地构建实测约 236 MB（此前复制整套 `node_modules` 和源码时约 1.53 GB）。worker 镜像只安装生产依赖并移除 Next 相关包，约 553 MB（此前 896 MB）；任务执行器已经拆到 `apps/worker`，镜像里不再包含 Web 源码。

查看状态：

```bash
docker compose ps
docker compose logs -f web
docker compose logs -f worker
```

健康检查：

```bash
curl -fsS http://localhost:3000/api/health
```

如果本机 3000 端口被开发服务器占用：

```bash
WEB_PORT=3001 docker compose up -d --build
```

如果要换 PostgreSQL 宿主机端口（只绑定 127.0.0.1）：

```bash
POSTGRES_PORT=5434 docker compose up -d
```

## 3. 首次配置

打开 `http://localhost:3000/setup`：

- 本机访问可以直接填写 GitHub OAuth App 的 Client ID / Client Secret；
- 公网访问需要在表单里填写 `SETUP_TOKEN`，否则页面锁定；
- GitHub OAuth App 的 Authorization callback URL 填 `https://你的域名/api/auth/callback/github`。
- 同时建议在 `.env` 设置 `AUTH_URL=https://你的域名`，确保 Auth.js 生成的回调地址和 GitHub 后台完全一致。本地开发如果是 `http://localhost:3000`，GitHub 回调也必须写成 `http://localhost:3000/api/auth/callback/github`，不能混用 `127.0.0.1`。

保存后登录，第一个用户或 `ADMIN_LOGINS` 中的用户可以进入设置页配置 AI 模型、邮件通道和站点地址。

默认 OAuth 登录只申请 `read:user user:email`。需要仓库管理、维护周报或补丁生成时，到 `/repos` 点「授权仓库管理」申请 `repo`；删除仓库时再单独申请 `delete_repo`。动态同步不需要额外权限。

## 4. 域名、TLS 与反向代理

把域名指向服务器，用 Caddy / Nginx / Traefik 终止 TLS，并反代到 Web。Compose 默认只把 Web 绑定到 `127.0.0.1`，外部访问应经过代理。

### Caddy

仓库提供 `deploy/Caddyfile`：

```caddyfile
{$RADAR_DOMAIN} {
    encode zstd gzip
    reverse_proxy web:3000
    header { -Server }
}
```

在 `.env` 设置域名后启动 TLS profile：

```dotenv
RADAR_DOMAIN=radar.example.com
```

```bash
docker compose --profile tls up -d web caddy
```

Caddy 会自动申请和续期 HTTPS 证书。如果 Caddy 不在同一台机器，把 `reverse_proxy` 改成 `127.0.0.1:3000` 或实际内网地址。

### 本地 TLS 演练

不配置真实域名也可以用 Caddy 的内部 CA 验证 HTTPS 和代理头：

```bash
CADDYFILE=./deploy/Caddyfile.local docker compose --profile tls up -d caddy
curl -k -I https://localhost:8443/login
```

`deploy/Caddyfile.local` 使用 `tls internal`，浏览器首次访问会提示证书不受信任；它只用于演练。

### Nginx

`deploy/nginx.conf` 提供 Let's Encrypt 证书路径、TLS 版本、`X-Forwarded-*` 和 WebSocket 升级示例。将域名和证书路径替换后，把 `proxy_pass` 指向 Web 的 `127.0.0.1:3000`。

### 安全头

应用通过 `apps/web/proxy.ts` 为页面和 API 设置：

- nonce-based CSP（脚本、样式、图片、连接、frame、form-action 限制）
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy`
- `Cross-Origin-Opener-Policy`
- 生产环境 `Strict-Transport-Security`（一年，includeSubDomains）

生产反向代理不要覆盖或删除这些响应头。HSTS 和 `upgrade-insecure-requests` 只在直接 HTTPS 或代理传入 `X-Forwarded-Proto: https` 时发送；Caddy 会自动设置，Nginx 示例也已设置。本地 HTTP 开发不会发送 HSTS。

然后：

- 设置页「站点地址」填 `https://radar.example.com`；
- GitHub Webhook 填 `https://radar.example.com/api/github/webhook`；
- 如果使用环境变量 `RADAR_BASE_URL`，它会覆盖页面设置。
- `RADAR_BASE_URL` 也会用于 `sitemap.xml`、`robots.txt` 和 OpenGraph 分享卡里的绝对地址；公开部署时请设为最终域名。

不要把 PostgreSQL 的 `5433` 端口暴露到公网。Compose 默认只绑定 `127.0.0.1`。

## 5. 候选池自动刷新

worker 每 6 小时检查一次候选池：如果最近一次采集超过 6 小时或从未运行，会在后台采集 `RADAR_TOPICS` 主题并富化 20 个待处理仓库。它优先使用页面保存的 GitHub token 和模型配置，失败后 30 分钟再试；多 worker 用 PostgreSQL advisory lock 避免重复采集。

- 管理员可以在设置页「候选池」查看已收录/已富化/待富化数量，手动刷新，或只富化待处理仓库（不重新采集）；
- 设置 `DISCOVERY_AUTO=off` 可以关闭自动采集，只保留手动刷新；
- 采集会消耗 GitHub Search 限额，富化会消耗模型额度，建议按站点规模调整 `RADAR_TOPICS`。

## 6. worker 与 Docker 沙箱

worker 负责定时同步、邮件/推送投递，以及 patch / 依赖升级 / 仓库验证。沙箱容器以调用方的非 root UID 运行；worker 自身是 root 时切到 1000:1000，丢弃全部 capabilities，使用只读根文件系统、tmpfs 缓存、`no-new-privileges` 和资源限制。后三者需要调用 Docker 构建不可信仓库代码，因此 Compose 把宿主机的 Docker socket 挂载给 worker：

```yaml
volumes:
  - /var/run/docker.sock:/var/run/docker.sock
```

这等价于给 worker 很高的宿主机权限。生产环境建议：

- worker 单独部署在一台隔离主机；
- 不要和数据库、内部服务共用宿主机；
- 只给 worker 访问 Docker socket，Web 不挂载；
- 在沙箱外再加网络出口限制和资源限制。

如果不需要 patch / 依赖升级 / 仓库验证，可以移除 worker 的 Docker socket 挂载。

worker 默认同时执行 2 个任务，可以用 `RADAR_WORKER_CONCURRENCY`（1–8）调整；单个用户最多同时执行 2 个 AI 任务。需要横向扩容时直接启动多个 worker：任务用 `status` 原子领取，同一个任务不会被重复执行；定时采集、清理、周报等使用 PostgreSQL advisory lock 去重。收到停止信号后，worker 会停止领取新任务，并最多等待 `RADAR_WORKER_SHUTDOWN_GRACE_MS`（默认 20 秒）让在途任务收尾，超时未完成的任务由心跳回收。多进程部署时，单用户并发上限按进程计算，如需严格全局限流请在反向代理或任务层再加一层控制。

worker 非常驻时（如不单独起 worker、靠 `RADAR_INLINE_JOBS` 默认值在 Web 进程内跑任务），Web 进程崩溃遗留的 running 僵尸任务没有周期回收器，只能依赖后续任务入队时触发的节流回收（至多 60 秒一次）。生产建议 worker 常驻（docker-compose 已如此，并显式设置 `RADAR_INLINE_JOBS=0`）。

### 沙箱资源调优

上面那套沙箱参数里，资源上限是可以在部署时调的。`packages/core/src/sandbox.ts` 每次 `docker run` 会读这三个环境变量，留空或全空白时用代码默认值：

| 变量 | 默认 | 对应 Docker 参数 | 说明 |
| --- | --- | --- | --- |
| `RADAR_SANDBOX_MEMORY` | `2g` | `--memory` | 单个沙箱容器的内存上限，接受 Docker 的 `512m` / `2g` 一类写法。装依赖或编译大型仓库被 OOM Kill 时上调。 |
| `RADAR_SANDBOX_CPUS` | `2` | `--cpus` | 单个沙箱容器可用的 CPU 核数，可写 `0.5`、`1.5` 这类小数，多 worker 并行时用它限制总占用。 |
| `RADAR_SANDBOX_PIDS_LIMIT` | `512` | `--pids-limit` | 进程/线程数上限，主要防 fork 炸弹；构建脚本需要大量并发进程时可上调。 |

```dotenv
RADAR_SANDBOX_MEMORY=4g
RADAR_SANDBOX_CPUS=4
RADAR_SANDBOX_PIDS_LIMIT=1024
```

注意几点：

- 每个沙箱是独立容器，宿主机峰值内存约等于 `RADAR_WORKER_CONCURRENCY × RADAR_SANDBOX_MEMORY`，上调前确认给 Docker daemon 和数据库留足余量，否则先被 OOM 打死的是宿主机上的其他容器。
- 变量名区分大小写，值原样传给 Docker CLI，不在应用侧做数值校验；写错格式（比如 `RADAR_SANDBOX_CPUS=two`）会让 `docker run` 直接失败，任务表现为执行错误而不是静默降级。
- 改完 `.env` 要用 `docker compose up -d worker` 重建容器才会把新值写进容器环境，`docker compose restart` 不会重新读取 `env_file`。本地直接跑 `pnpm worker` 时改 shell 环境后重启进程即可。
- 其余沙箱约束写在代码里不可配置：只读根文件系统、`--tmpfs /tmp` 固定 1 GB、`--ulimit nofile=1024:1024`、`--cap-drop ALL`、`no-new-privileges`。构建需要更大工作缓存时，调大 `--tmpfs` 需要改源码。

### 依赖索引与 star 抓取预算

两个发现信号源都跑在 worker 里，都需要常驻 worker 才会有数据：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `RADAR_DEPS_INDEX` | 开（`1`） | 依赖索引。worker 每 10 分钟挑最多 20 个「无清单或超过 14 天」的仓库入队 `manifest-index`，每仓库最多 4 次 GitHub contents 请求。产物是 `repo_manifests`，驱动 feed 的「依赖重合」区块。设成 `0` 就整个关掉，feed 不再显示这一块。 |
| `RADAR_CO_STAR` | 关（`0`） | 共同 star 者。开启后 worker 每 10 分钟挑最多 5 个仓库入队 `star-sample`，feed 卡片出现 co-star 证据，详情页出现「找相似」按钮。**首发默认关**：抓取走 GitHub core 配额，建议先在演示站打开观察一周调度与限流。 |
| `RADAR_CO_STAR_SAMPLE` | `500` | 每次抓取的 stargazer 样本上限，按 100/页换算请求数（500 → 5 页），最大 3000。调大能提高共现信号质量，代价是配额消耗线性上升。 |
| `RADAR_CO_STAR_BUDGET_RATIO` | `0.25` | star 抓取的每日预算比例。用 GitHub `/rate_limit` 返回的 core 剩余量乘这个比例得到当日可用的页数，用完即当天停止、UTC 零点恢复。多 worker / 多 token 部署时这是**每进程各自记账**的近似值，不是全局硬上限。 |

启用顺序建议：

1. 先只开 `RADAR_DEPS_INDEX=1`（默认就是开的），确认 `repo_manifests` 在涨、feed 依赖重合区块有数据；
2. 确认 worker 常驻、GitHub token 有 `public_repo` 以上权限、`/rate_limit` 还能正常返回；
3. 再开 `RADAR_CO_STAR=1`，观察 `/ops` 与 worker 日志里的 star 抓取是否触发 403/次级限流；
4. 稳定后再考虑上调 `RADAR_CO_STAR_SAMPLE`，或把 `RADAR_CO_STAR_BUDGET_RATIO` 提到 0.3–0.4。

注意几点：

- 两个信号源都依赖**常驻 worker**。`RADAR_INLINE_JOBS` 在 Web 进程里跑任务时不会定期调度这些后台任务，频道会一直是空的。
- 预算耗尽时 worker 会写 `app_settings['costar.deferredUntil']`，当天不再入队 star-sample，但其它后台任务不受影响；手动「找相似」被预算拒绝只降级为「用已有样本求交集」，不写这个标记。
- `repo_stargazers` 和 `app_settings` 里的 `costar.samples.fetched` / `costar.budget` 必须成对清理。只清表会让 worker 认为样本仍然新鲜而不再补抓，出现「表空但账本新鲜」的长期空窗；`pnpm radar demo-seed` 的重置段已经按这条规则处理演示数据。
- 依赖重合是**跨用户**聚合的：`repo_manifests` 只按仓库名索引，谁维护该项目就在自己的 feed 里看到重合候选。因此多用户部署下，某个用户维护的私有仓库名可能以候选形式出现在其他用户的 feed 里。推荐单用户或可信团队内部使用；需要严格隔离时按实例拆分部署。

### 安全告警

**docker.sock 等于宿主机 root。** worker 容器挂载 `/var/run/docker.sock` 后，worker 内的任意代码都可以直接指挥宿主机的 Docker daemon：创建特权容器、挂载宿主根文件系统、读取其他容器的环境变量和卷、停止或篡改数据库。这条路径**不受**沙箱容器本身的任何限制（非 root UID、`--cap-drop ALL`、只读根文件系统都只作用于沙箱子容器）。任何能写入 worker 进程的攻击（依赖投毒、被入侵的任务载荷、暴露的 worker 调试口）在效果上都等同于拿到宿主机 root。因此：

- 公网部署默认把 worker 当作「可信边界内的组件」对待：不暴露 worker 端口，不让不可信代码进入 Web/worker 进程本身；
- 多租户或不受信任环境不要共享这台宿主机，考虑专用构建机 + 远程 Docker daemon（TLS/套接字转发）或 gVisor / Kata 一类强隔离运行时；
- 不需要试接入 / 补丁 / 仓库验证功能时，直接删掉这段 volume 挂载，收敛攻击面。

**沙箱容器运行在 Docker 默认 bridge 网络，不是无网沙箱。** `packages/core/src/sandbox.ts` 以 `--network bridge` 启动沙箱：执行不可信仓库代码的容器需要访问公网下载依赖（npm / pip / go / cargo 安装），所以没有断网；代价是沙箱内的代码同样可以：

- 主动外连任意公网地址（数据外带、反弹连接）；
- 访问 docker bridge 网关和宿主机上绑定了非回环地址的服务端口；
- 与同处默认 bridge 的其他容器互访——Compose 服务在项目网络里、默认不被沙箱直连，但手工用 `docker run`（不带 `--network`）启动的容器会落在同一 bridge 上。

沙箱已有的约束（非 root UID、`--cap-drop ALL`、`no-new-privileges`、只读根文件系统、内存/CPU/PID/文件句柄限额）只限制容器内的破坏，不限制网络行为。需要更强隔离时在沙箱外补一层：专用防火墙/代理强制出口白名单、`--network none` + 预置离线缓存，或独立构建机。

## 6.5 推广/演示实例（可选）

如果官网只用于推广和只读演示，不希望访客在实例里创建账号或保存个人数据，使用推广模式：

```bash
# 一条命令：推广模式 + 只读演示 + 写入演示数据
RADAR_PROMO_MODE=1 RADAR_DEMO_MODE=1 docker compose --profile demo up -d --build
```

也可以分开执行：

```bash
RADAR_PROMO_MODE=1 RADAR_DEMO_MODE=1 docker compose up -d --build
docker compose run --rm demo-seed        # 等价于 pnpm radar demo-seed
# 或者：DATABASE_URL=... pnpm radar demo-seed
```

`RADAR_PROMO_MODE=1` 会：

- 在官网顶部显示「推广站 · 只读演示」
- 关闭普通访客的 GitHub 登录，只保留 `demo-radar` 只读演示账号
- 登录页明确提示用户自行部署完整实例
- 建议、同感和公开排期交给独立的 Feedback Desk 服务，不写入 RepoRadar 主库

### 外部留言台 Feedback Desk

官网的「建议与公开排期」读取桌面的 Feedback Desk 公开 API，并用官网自己的 UI 渲染：

```bash
cd ~/Desktop/feedback-desk
npm start
```

RepoRadar 配置：

```env
FEEDBACK_DESK_URL=http://127.0.0.1:8787
FEEDBACK_DESK_PROJECT=repo-radar
```

后台：

```text
http://127.0.0.1:8787/admin
```

管理员令牌在 `feedback-desk/data/admin-token.txt`。

注意：

- 官网通过浏览器请求 Feedback Desk 的公开 API，所以 `FEEDBACK_DESK_URL` 必须是访客浏览器能访问的地址；公网部署时不能只写 `127.0.0.1`。
- 官网 CSP 的 `connect-src` 会自动允许 `FEEDBACK_DESK_URL` 的 origin。
- 留言和排期保存在 `feedback-desk/data/db.sqlite`，不在 RepoRadar 的 Postgres 里。
- `FEEDBACK_DESK_URL` 变更后需要重启 Web（或重新构建）让新地址生效。

演示账号 `demo-radar` 带 10 个仓库、画像、收藏、订阅和两个维护项目。**演示账号是只读的**：
反馈、订阅、设置、收藏集、生成任务和推送订阅都会被拦截并跳回首页，顶部会显示「演示账号只读」；
接入/换库等需要真实授权的操作会提示登录 GitHub。

注意：

- **演示模式是公开入口**，任何访问者都能以 `demo-radar` 身份浏览；不要在有私有数据的实例上开启。
- 推广模式不会创建访客账号，也不会保存访客的 GitHub Token 或个人配置。
- 演示账号没有 GitHub token，不会读取或修改任何真实仓库。
- 升级前先关闭 `RADAR_DEMO_MODE`，或确认演示数据不包含敏感内容。
- 需要重置演示数据时重新执行 `demo-seed`（幂等），或删除 `demo-radar` 用户后重跑。
- 真正给用户使用的完整实例请设置 `RADAR_PROMO_MODE=0`，并配置自己的 GitHub OAuth。

## 7. 升级

```bash
git pull
docker compose build
docker compose up -d
```

`migrate` 服务只执行 `packages/core/src/db/migrations/` 中尚未应用的版本，并把版本和 checksum 记录到 `schema_migrations`。历史迁移文件被修改时会拒绝启动；升级前先备份数据库。

## 8. 备份与恢复

备份：

```bash
pnpm db:backup
```

会写入 `backups/repo-radar-<时间>.dump` 和对应的 `.sha256`。本机没有 `pg_dump` 时会自动使用 Compose 的 postgres 容器。

恢复前先确认当前数据库已有可恢复备份，然后执行：

```bash
CONFIRM=YES pnpm db:restore backups/repo-radar-<时间>.dump
```

恢复会清理并覆盖目标数据库中的对象。数据库数据保存在命名卷 `radar-pgdata` 中。

## 9. 停止

```bash
docker compose down
```

这会保留数据库卷。只有确认要删除全部数据时才使用：

```bash
docker compose down -v
```

## 10. 限流、配额与公测白名单

管理员可以在设置页「限流与配额」调整每用户每日 AI 调用/token、全站 token 预算、任务频率、Copilot 消息数和邮件/推送投递数。`0` 表示不限制；关闭「启用 AI 功能」会立即阻止新的 AI 任务和 Copilot 请求，GitHub 动态同步不受影响。

公测阶段建议在 `.env` 设置：

```dotenv
ALLOWED_LOGINS=alice,bob
```

设置后只有名单内的 GitHub 登录名可以登录，`ADMIN_LOGINS` 会自动包含。留空表示开放注册。

## 11. 数据保留

管理员在设置页「数据保留与自动清理」配置保留天数；worker 每天最多执行一次，也可以手动清理。`0` 表示永久保留。默认清理已读通知、已发送/失败投递、已完成任务、动态事件、LLM 用量、采集记录和验证记录；AI 生成内容和 Copilot 对话默认永久保留。多 worker 使用 PostgreSQL advisory lock 避免重复清理。

## 12. 监控与告警

设置 `METRICS_TOKEN` 后，Prometheus 可以抓取：

```yaml
scrape_configs:
  - job_name: repo-radar
    metrics_path: /api/metrics
    authorization:
      type: Bearer
      credentials: 你的 METRICS_TOKEN
    static_configs:
      - targets: ['127.0.0.1:3000']
```

`/ops` 管理面板会显示任务、投递、token 用量、数据库大小、最近失败和告警记录。worker 每 5 分钟检查失败任务、失败投递、队列积压和心跳超时；告警邮件通过设置页的邮件通道发送，阈值和收件人可在 `/ops` 配置，也可以用 `ALERT_EMAILS` 指定。
