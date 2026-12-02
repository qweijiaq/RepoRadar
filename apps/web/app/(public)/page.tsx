import Link from 'next/link'
import { CopyButton } from '@/components/ui/CopyButton'
import { ExternalFeedback } from './external-feedback'
import { IterationTimeline } from './site-sections'
import { ZoomImage } from './zoom-image'
import {
  DOCKER_COMMAND,
  FEATURES,
  GITHUB_RELEASES_URL,
  GITHUB_URL,
  HERO_BADGES,
  SCREENSHOTS,
  SELF_HOST_STEPS,
  WORKFLOW_STEPS,
  type FeatureItem,
} from './site-content'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'RepoRadar — 给你的项目找到下一块拼图',
  description:
    'RepoRadar 从你正在维护的项目出发，找到值得接入的开源库，用证据和 Docker 沙箱验证，再把决策记录下来。Apache-2.0，自托管。',
  openGraph: {
    title: 'RepoRadar — 给你的项目找到下一块拼图',
    description:
      '从正在维护的项目出发，找候选、看证据、在沙箱里验证接入。开源、自托管、数据留在自己的数据库。',
    type: 'website',
  },
}

const ICON_PATHS: Record<FeatureItem['icon'], React.ReactNode> = {
  radar: (
    <>
      <circle cx="12" cy="12" r="8.5" opacity="0.35" />
      <circle cx="12" cy="12" r="4.8" opacity="0.65" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <path d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2" opacity="0.55" />
    </>
  ),
  spark: (
    <>
      <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9Z" />
      <path d="M18.6 16.4 19.3 19l2.3.8-2.3.8-.7 2.3-.7-2.3-2.3-.8 2.3-.8Z" opacity="0.7" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 19 6v5.3c0 4.3-2.9 7.4-7 9.5-4.1-2.1-7-5.2-7-9.5V6Z" />
      <path d="m8.6 11.8 2.2 2.2 4.6-4.7" />
    </>
  ),
  compare: (
    <>
      <rect x="3.5" y="4" width="7" height="7" rx="1.4" />
      <rect x="13.5" y="13" width="7" height="7" rx="1.4" />
      <path d="M13.5 6.2h3.8a2 2 0 0 1 2 2v2.3M10.5 17.8H6.7a2 2 0 0 1-2-2v-2.3" opacity="0.7" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5" width="17" height="15" rx="2" />
      <path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17" />
      <path d="M7.5 13h2M11 13h2M14.5 13h2M7.5 16.5h2M11 16.5h2" opacity="0.65" />
    </>
  ),
  server: (
    <>
      <rect x="4" y="4" width="16" height="6" rx="1.6" />
      <rect x="4" y="14" width="16" height="6" rx="1.6" />
      <path d="M7.5 7h.01M7.5 17h.01M11 7h6M11 17h6" opacity="0.7" />
    </>
  ),
}

export default async function HomePage() {
  const promoMode = process.env.RADAR_PROMO_MODE === '1'
  const feedbackDeskUrl = (process.env.FEEDBACK_DESK_URL?.trim() || 'http://127.0.0.1:8787').replace(/\/+$/, '')
  const feedbackDeskProject = process.env.FEEDBACK_DESK_PROJECT?.trim() || 'repo-radar'

  return (
    <div className="lp-page">
      {promoMode ? (
        <aside className="lp-promo-banner" aria-label="站点说明">
          <span className="lp-promo-chip">推广站 · 只读演示</span>
          <p>
            这是 RepoRadar 的项目官网和只读演示，不提供在线账号、GitHub 授权或数据托管。
            真正使用请 clone 后自托管。
          </p>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            查看自托管方式 ↗
          </a>
        </aside>
      ) : null}

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="eyebrow">PROJECT-FIRST · OPEN SOURCE · APACHE-2.0</p>
          <a className="lp-release" href={GITHUB_RELEASES_URL} target="_blank" rel="noreferrer">
            <span className="lp-release-dot" aria-hidden="true" />
            v0.1.0 已发布
            <span aria-hidden="true">↗</span>
          </a>
          <h1>
            给你的项目
            <br />
            <span>找到下一块拼图</span>
          </h1>
          <p className="lead">
            RepoRadar 不是又一个 star 榜单。它从你正在维护的项目出发，找值得接入的开源库，
            用证据和 Docker 沙箱验证，再把「接入 / 放弃 / 稍后」的决策记录下来。
          </p>
          <p className="lp-hero-note">
            {promoMode
              ? '本站只做推广和只读演示，不托管用户账号或个人数据。要真正使用，请自己部署一套。'
              : '不提供官方托管服务。数据、Token 和模型 Key 都留在你自己的 Postgres 里。'}
          </p>

          <div className="lp-actions">
            <a className="btn solid" href={GITHUB_URL} target="_blank" rel="noreferrer">
              在 GitHub 自托管
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d="M7 17 17 7M9 7h8v8" />
              </svg>
            </a>
            <Link className="btn" href={promoMode ? '/login' : '/workbench/integrations'}>
              {promoMode ? '查看只读演示' : '打开项目副驾'}
            </Link>
          </div>

          <div className="lp-command">
            <span className="lp-command-label">快速开始</span>
            <code>{DOCKER_COMMAND}</code>
            <CopyButton value={DOCKER_COMMAND} label="复制" className="lp-copy" />
          </div>

          <ul className="lp-badges">
            {HERO_BADGES.map((badge) => (
              <li key={badge}>{badge}</li>
            ))}
          </ul>
        </div>

        <div className="lp-hero-art">
          <div className="lp-shot">
            <div className="lp-shot-bar">
              <span className="lp-shot-dot" />
              <span className="lp-shot-dot" />
              <span className="lp-shot-dot" />
              <span className="lp-shot-url">your-radar.local/feed</span>
            </div>
            <ZoomImage
              src="/screenshots/radar-preview.webp"
              fullSrc="/screenshots/radar-full.webp"
              alt="RepoRadar 每日雷达界面，包含机会卡、隐藏宝石和个性化排序"
              width={1080}
              height={1044}
              priority
              className="lp-hero-zoom"
            />
          </div>
          <div className="lp-float lp-float-a">
            <span>今日雷达</span>
            <strong>按你的口味排序</strong>
            <small>机会卡 · 隐藏宝石</small>
          </div>
          <div className="lp-float lp-float-b">
            <span>沙箱验证</span>
            <strong>真实构建，不靠感觉</strong>
            <small>diff · 命令 · 日志</small>
          </div>
        </div>
      </section>

      <div className="lp-stats" aria-label="项目概览">
        <div className="lp-stat">
          <strong>v0.1.0</strong>
          <span>当前发布</span>
        </div>
        <div className="lp-stat">
          <strong>Apache-2.0</strong>
          <span>开源许可证</span>
        </div>
        <div className="lp-stat">
          <strong>1 条命令</strong>
          <span>Docker Compose 启动</span>
        </div>
        <div className="lp-stat">
          <strong>项目优先</strong>
          <span>从维护项目出发</span>
        </div>
      </div>

      <section className="lp-why">
        <div>
          <p className="lp-kicker">WHY REPORADAR</p>
          <h2>从「我的项目」开始，而不是从榜单开始</h2>
          <p>
            你不是缺一个仓库列表。你缺的是：这个项目下一步该补什么、为什么是它、接入风险有多大，
            以及做完之后怎么记住这个决定。
          </p>
        </div>
        <div className="lp-why-list">
          <div>
            <span>01</span>
            <strong>项目上下文优先</strong>
            <p>从你正在维护的项目和真实依赖出发，而不是把全站热门推给所有人。</p>
          </div>
          <div>
            <span>02</span>
            <strong>证据 + 沙箱验证</strong>
            <p>候选库带版本、活跃度、README 片段和依赖冲突；需要动手时进 Docker 真实构建。</p>
          </div>
          <div>
            <span>03</span>
            <strong>决策可以回看</strong>
            <p>接入、不感兴趣、稍后处理都会留下记录，下一次不用重新判断。</p>
          </div>
        </div>
      </section>

      <section className="lp-section" id="features">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">CAPABILITIES</p>
            <h2>选一个项目，做四件事</h2>
          </div>
          <p>
            找候选、看证据、验证接入、记录决策。每日发现还在，但它不再是主线。
          </p>
        </div>

        <div className="lp-features">
          {FEATURES.map((feature) => (
            <article className="lp-feature" key={feature.title}>
              <span className="lp-feature-no">{feature.no}</span>
              <span className="lp-feature-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  {ICON_PATHS[feature.icon]}
                </svg>
              </span>
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-section" id="workflow">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">WORKFLOW</p>
            <h2>从项目出发，完成一次决策</h2>
          </div>
          <p>不需要每天刷。一个项目、一个缺口、一个可验证的下一步。</p>
        </div>

        <div className="lp-steps">
          {WORKFLOW_STEPS.map((step) => (
            <div className="lp-step" key={step.no}>
              <span className="lp-step-no">{step.no}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="lp-section" id="self-host">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">SELF-HOST</p>
            <h2>真正使用：自己部署一套</h2>
          </div>
          <p>
            RepoRadar 不提供官方在线服务。你的数据库、GitHub OAuth、模型 Key 和备份都由你自己管理。
            官网实例只负责介绍和只读演示。
          </p>
        </div>

        <div className="lp-selfhost-grid">
          {SELF_HOST_STEPS.map((step) => (
            <article className="lp-selfhost-step" key={step.no}>
              <span className="lp-selfhost-no">{step.no}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <code>{step.code}</code>
            </article>
          ))}
        </div>

        <p className="lp-selfhost-note">
          部署完成后打开 <code>/setup</code> 配置自己的 GitHub OAuth；GitHub 回调地址填
          <code>https://你的域名/api/auth/callback/github</code>。详细步骤见{' '}
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            README 快速开始 ↗
          </a>
        </p>
      </section>

      <section className="lp-section" id="screenshots">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">INSIDE</p>
            <h2>先把界面看清楚</h2>
          </div>
          <p>截图来自真实部署，不是设计稿。启动 demo-seed 后也能看到同样的界面。</p>
        </div>

        <div className="lp-shots">
          {SCREENSHOTS.map((shot) => (
            <figure className="lp-shot-card" key={shot.src}>
              <ZoomImage
                src={shot.src}
                fullSrc={shot.fullSrc}
                alt={shot.alt}
                width={shot.width}
                height={shot.height}
                className="lp-shot-zoom"
              />
              <figcaption>{shot.caption}</figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="lp-section" id="timeline">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">ITERATIONS</p>
            <h2>迭代时间线</h2>
          </div>
          <p>从开源到 v0.1.0，再到下一阶段的采集与通知扩展。</p>
        </div>

        <IterationTimeline />
      </section>

      <section className="lp-section" id="community">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">FEEDBACK DESK</p>
            <h2>建议与公开排期</h2>
          </div>
          <p>
            留言、维护者回复、拒绝原因和同感都由独立的 Feedback Desk 服务处理。
            它们保存在留言台自己的数据库里，不进入 RepoRadar 主库。
          </p>
        </div>

        <ExternalFeedback apiUrl={feedbackDeskUrl} project={feedbackDeskProject} />
      </section>

      <section className="lp-cta">
        <div>
          <p className="lp-kicker">GET STARTED</p>
          <h2>把雷达跑在你自己的机器上</h2>
          <p>
            clone、配置 .env、启动 Compose。没有官方托管，没有在线账号，也没有隐藏的云端依赖。
          </p>
        </div>
        <div className="lp-cta-actions">
          <a className="btn solid" href={GITHUB_URL} target="_blank" rel="noreferrer">
            在 GitHub 自托管
          </a>
          <Link className="btn" href={promoMode ? '/login' : '/workbench/integrations'}>
            {promoMode ? '查看只读演示' : '打开项目副驾'}
          </Link>
        </div>
      </section>
    </div>
  )
}
