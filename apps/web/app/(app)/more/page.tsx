import Link from 'next/link'
import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { isAdminUser } from '@/lib/admin'
import { sessionUser } from '@/lib/session'

export const dynamic = 'force-dynamic'
export const metadata = { title: '更多 — RepoRadar' }

const LINKS = [
  {
    href: '/daily',
    title: '每日雷达',
    body: 'GitHub 每日飙升 Top10，按天回看榜单。',
  },
  {
    href: '/discover',
    title: '发现',
    body: '用一句话描述你想找的能力，跨仓库召回候选。',
  },
  {
    href: '/trends',
    title: '趋势',
    body: '本周 star 增长、新库速度榜和主题动量。',
  },
  {
    href: '/workbench',
    title: '工作台',
    body: '维护、接入、换库、关注和周报的完整入口。',
  },
  {
    href: '/repos',
    title: '仓库管理',
    body: '批量新建、修改和删除自己的 GitHub 仓库。',
  },
  {
    href: '/teams',
    title: '团队',
    body: '共享收藏集、维护项目和团队周报。',
  },
  {
    href: '/tasks',
    title: '任务',
    body: '查看后台 AI 任务的进度、失败原因和重试。',
  },
  {
    href: '/inbox',
    title: '收件箱',
    body: 'GitHub 动态、版本发布、AI 报告和系统通知。',
  },
]

export default async function MorePage() {
  const session = await auth()
  const currentUser = sessionUser(session)
  if (!currentUser) redirect('/login')

  const admin = await isAdminUser(currentUser)

  return (
    <div className="page narrow">
      <section className="feed-head">
        <div>
          <p className="eyebrow">更多</p>
          <h1>更多入口</h1>
          <p className="feed-meta">
            主路径只保留「今日 / 项目 / 报告」。发现、趋势、工作台和仓库管理放在这里。
          </p>
        </div>
      </section>

      <div className="more-grid">
        {LINKS.map((link) => (
          <Link className="more-card" href={link.href} key={link.href}>
            <h2>{link.title}</h2>
            <p>{link.body}</p>
            <span>打开 ↗</span>
          </Link>
        ))}
        {admin ? (
          <Link className="more-card" href="/ops">
            <h2>运维面板</h2>
            <p>任务、投递、token 用量、告警和验收检查。仅管理员可见。</p>
            <span>打开 ↗</span>
          </Link>
        ) : null}
      </div>

      <p className="muted small">
        <Link href="/settings">设置</Link> 里可以管理偏好、通知、模型和隐私数据。
      </p>
    </div>
  )
}
