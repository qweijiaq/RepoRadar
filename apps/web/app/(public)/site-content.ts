export const GITHUB_URL = 'https://github.com/qweijiaq/RepoRadar'
export const GITHUB_RELEASES_URL = `${GITHUB_URL}/releases`
export const DOCKER_COMMAND = 'docker compose up -d --build'

export const HERO_BADGES = [
  'Apache-2.0',
  'Docker Compose 自托管',
  '数据留在自己的 Postgres',
  'MCP / Claude Code / Cursor',
  '中文 · English',
]

export interface FeatureItem {
  no: string
  icon: 'radar' | 'spark' | 'shield' | 'compare' | 'calendar' | 'server'
  title: string
  body: string
}

export const FEATURES: FeatureItem[] = [
  {
    no: '01',
    icon: 'spark',
    title: '给项目找下一块拼图',
    body: '选中正在维护的项目，结合真实依赖和代码上下文，找可以补位的库，给出理由、步骤和风险。',
  },
  {
    no: '02',
    icon: 'shield',
    title: '沙箱验证，不靠感觉',
    body: '在 Docker 里真实 clone、install、build，补丁带 diff、命令和日志。只在本机验证，不碰远端仓库。',
  },
  {
    no: '03',
    icon: 'compare',
    title: '相似项目对比',
    body: '能力矩阵、可借鉴的设计和直接照搬的风险，帮你判断该换库、该组合，还是继续用现状。',
  },
  {
    no: '04',
    icon: 'calendar',
    title: '维护周报',
    body: '健康度、依赖升级、Issue/PR 待办合成一张周报；依赖会查真实 lockfile、npm/PyPI/Go/crates.io 和 OSV。',
  },
  {
    no: '05',
    icon: 'radar',
    title: '每天也能看一眼',
    body: '机会卡、隐藏宝石和工具库作为第二入口；不想刷的时候，就只处理项目里的下一件事。',
  },
  {
    no: '06',
    icon: 'server',
    title: '自托管与团队协作',
    body: '团队工作区、共享收藏集、公开证据和 RSS/JSON 分发都跑在你自己的实例里。没有官方托管，也没有数据代管。',
  },
]

export interface WorkflowStep {
  no: string
  title: string
  body: string
}

export const WORKFLOW_STEPS: WorkflowStep[] = [
  {
    no: '01',
    title: '选项目',
    body: '从正在维护的项目开始，读取技术栈、依赖和最近变化。',
  },
  {
    no: '02',
    title: '找候选',
    body: '结合项目上下文、依赖关系和 GitHub 搜索，召回能补位的库。',
  },
  {
    no: '03',
    title: '验证',
    body: '查看证据；需要动手时进 Docker 沙箱，真实安装和构建。',
  },
  {
    no: '04',
    title: '决策',
    body: '接入、不感兴趣或稍后处理；记录进建议库，下次直接回看。',
  },
]

export interface SelfHostStep {
  no: string
  title: string
  body: string
  code: string
}

export const SELF_HOST_STEPS: SelfHostStep[] = [
  {
    no: '01',
    title: '克隆仓库',
    body: '拿到完整源码、Dockerfile、迁移和部署脚本。',
    code: 'git clone https://github.com/qweijiaq/RepoRadar.git',
  },
  {
    no: '02',
    title: '配置自己的环境',
    body: '复制 .env.example，至少设置 AUTH_SECRET、ADMIN_LOGINS、SETUP_TOKEN；建议加上 GITHUB_TOKEN。',
    code: 'cp .env.example .env',
  },
  {
    no: '03',
    title: '启动并完成 OAuth',
    body: '用 Docker Compose 启动，然后打开 /setup 配置自己的 GitHub OAuth 和模型 Key。',
    code: 'docker compose up -d --build',
  },
]

export interface ScreenshotItem {
  src: string
  fullSrc: string
  alt: string
  caption: string
  width: number
  height: number
}

export const SCREENSHOTS: ScreenshotItem[] = [
  {
    src: '/screenshots/feed-onboarding-preview.webp',
    fullSrc: '/screenshots/feed-onboarding-full.webp',
    alt: 'RepoRadar 每日雷达和新手引导界面',
    caption: '每日雷达：机会卡、隐藏宝石和工具库',
    width: 1400,
    height: 875,
  },
  {
    src: '/screenshots/repo-page-preview.webp',
    fullSrc: '/screenshots/repo-page-full.webp',
    alt: 'RepoRadar 仓库详情页，包含版本、证据和接入入口',
    caption: '仓库页：版本、证据和下一步动作',
    width: 1100,
    height: 688,
  },
  {
    src: '/screenshots/trends-preview.webp',
    fullSrc: '/screenshots/trends-full.webp',
    alt: 'RepoRadar 趋势页，包含本周开源简报、新库速度榜和主题热度',
    caption: '趋势页：本周开源在涨什么，以及新库速度榜',
    width: 1200,
    height: 750,
  },
]

export interface IterationItem {
  date: string
  tag: string
  title: string
  body: string
  items: string[]
  upcoming?: boolean
}

export const ITERATIONS: IterationItem[] = [
  {
    date: '2026-10-31',
    tag: 'M0',
    title: '开源与可部署',
    body: '从私有项目变成可以 clone 和部署的开源项目。',
    items: ['首次开源版本', 'Docker Compose 部署栈', '账号导出与删除', '配额和登录白名单'],
  },
  {
    date: '2026-11-01',
    tag: 'M1',
    title: '发布工程与安全',
    body: '把“能跑”补成“敢发布”：迁移、备份、测试、安全边界。',
    items: ['Next.js 16 / TypeScript 7', '版本化迁移与备份工具', 'Playwright E2E + CI', '安全头、TLS 与沙箱加固'],
  },
  {
    date: '2026-11-02',
    tag: 'M2',
    title: 'AI 工作台与证据链',
    body: '从推荐一条仓库，扩展到验证它、对比它、接入它。',
    items: ['接入预演与换库沙盘', '贡献雷达与代码级证据', 'MCP 决策工具', 'OSV 安全公告与模型评测'],
  },
  {
    date: '2026-11-03',
    tag: 'M3',
    title: '趋势与公开分发',
    body: '让发现结果可以被分享、导出和持续追踪。',
    items: ['每日榜单与新库速度榜', '趋势海报与分享卡', 'AI 主题补全', '一键 ZIP 导出'],
  },
  {
    date: '2026-11-06',
    tag: 'v0.1.0',
    title: '可自托管的 v0.1',
    body: '团队协作、公开证据、配置检查和发布级验收一起到位。',
    items: ['团队工作区与共享资源', '公开证据页与 README 徽章', 'RSS / 公开 JSON', '干净环境 Docker Compose 验收'],
  },
  {
    date: '下一步',
    tag: 'R1',
    title: '采集与通知扩展',
    body: '把雷达接到更多开发者讨论和团队工作流里。',
    items: ['HN / Reddit 信号源', 'Webhook 通知渠道', '沙箱批量验收', 'MCP 客户端实接'],
    upcoming: true,
  },
]
