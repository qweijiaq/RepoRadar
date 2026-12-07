import Link from 'next/link'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { redirect } from 'next/navigation'
import { signInDemoAction, signInDevAction, signInGithubAction } from '@/app/actions'
import { auth } from '@/auth'
import { resolveGithubCredentials } from '@/lib/oauth-config'
import { sessionUser } from '@/lib/session'

export const dynamic = 'force-dynamic'

const GITHUB_URL = 'https://github.com/qweijiaq/RepoRadar'

interface LoginPageProps {
  searchParams: Promise<{ configured?: string; error?: string }>
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const params = await searchParams
  const session = await auth()
  if (sessionUser(session)) redirect('/feed')

  const devMode = process.env.AUTH_DEV_MODE === '1' && process.env.NODE_ENV !== 'production'
  const demoMode = process.env.RADAR_DEMO_MODE === '1'
  // 推广实例只允许只读演示，不开放真实账号。
  const promoMode = process.env.RADAR_PROMO_MODE === '1'
  const credentials = promoMode ? null : await resolveGithubCredentials()

  return (
    <div className="page">
      <div className="auth-card">
        <p className="eyebrow">{promoMode ? '只读演示' : '登录'}</p>
        <h1>{promoMode ? '查看只读演示' : '进入你的雷达'}</h1>

        {promoMode ? (
          <p className="muted">
            这是 RepoRadar 的项目官网和只读演示，不会创建账号，也不会读取你的 GitHub。
            要真正使用完整功能，请 clone 后自行部署一套。
          </p>
        ) : (
          <p className="muted">
            用 GitHub 登录，RepoRadar 会读取你最近的公开 star 来建立口味画像。默认只申请公开资料权限；
            仓库管理和补丁生成需要稍后在仓库页额外授权。
          </p>
        )}

        {promoMode ? (
          <div className="notice success">
            本站是推广与演示实例，不提供在线账号、GitHub 授权或数据托管。建议和排期由独立的
            Feedback Desk 服务处理。
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              查看自托管方式 ↗
            </a>
          </div>
        ) : null}

        {!promoMode && params.configured === '1' ? (
          <div className="notice success">GitHub 登录已配置完成，请使用 GitHub 登录。</div>
        ) : null}
        {params.error ? (
          <div className="notice">
            登录未完成：账号不在当前内测名单，或 GitHub 授权被取消。需要加入白名单请联系管理员。
          </div>
        ) : null}

        {!promoMode && credentials ? (
          <form action={signInGithubAction}>
            <SubmitButton className="btn solid">
              使用 GitHub 登录
            </SubmitButton>
          </form>
        ) : null}

        {!promoMode && !credentials ? (
          <div className="notice">
            尚未配置 GitHub 登录。请先<Link href="/setup">完成 OAuth 配置</Link>。
          </div>
        ) : null}

        {demoMode ? (
          <form action={signInDemoAction}>
            <button className={promoMode ? 'btn solid' : 'btn'} type="submit">
              {promoMode ? '以只读演示账号进入' : '以演示账号进入'}
            </button>
            <p className="muted small">
              {promoMode
                ? '演示账号使用预置数据，只读，不会写入你的账号或 GitHub。'
                : '演示账号使用预置数据，不会读取你的 GitHub；仓库权限、补丁生成等需要真实授权的功能会提示登录。'}
            </p>
          </form>
        ) : null}

        {promoMode && !demoMode ? (
          <div className="notice">
            当前实例没有开启演示账号。要使用 RepoRadar，请在
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              自己的机器上部署
            </a>
            。
          </div>
        ) : null}

        {!promoMode && devMode ? (
          <form action={signInDevAction}>
            <SubmitButton className="btn">
              本地演示登录
            </SubmitButton>
          </form>
        ) : null}

        <p className="muted small">
          <Link href="/">返回官网</Link>
          {' · '}
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </p>
      </div>
    </div>
  )
}
