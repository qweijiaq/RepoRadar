import Link from 'next/link'
import Script from 'next/script'
import { Suspense } from 'react'
import { auth } from '@/auth'
import { ActivityHeartbeat } from '@/components/ActivityHeartbeat'
import { HeaderScrollState } from '@/components/HeaderScrollState'
import { CommandPalette } from '@/components/CommandPalette'
import { JobsIndicator } from '@/components/JobsIndicator'
import { MobileNav } from '@/components/MobileNav'
import { NavLink } from '@/components/NavLink'
import { SiteBrand } from '@/components/SiteBrand'
import { ThemeToggle } from '@/components/ThemeToggle'
import { UnreadBadge } from '@/components/UnreadBadge'
import { Icon } from '@/components/ui/icon'
import { isDemoLogin } from '@/lib/readonly'
import { sessionUser } from '@/lib/session'
import { ReadonlyNotice } from '@/components/ReadonlyNotice'
import { signOutAction } from '@/app/actions'

const PRIMARY_NAV = [
  { href: '/feed', label: '今日', prefixes: ['/feed', '/collections'] },
  {
    href: '/workbench/integrations',
    label: '项目',
    prefixes: [
      '/workbench',
      '/repos',
      '/maintain',
      '/issue',
      '/issue-plan',
      '/patch',
      '/compare',
      '/watch',
      '/integrations',
    ],
  },
  { href: '/library', label: '报告', prefixes: ['/library', '/history'] },
  {
    href: '/more',
    label: '更多',
    prefixes: ['/more', '/discover', '/trends', '/teams', '/ops', '/daily'],
  },
  { href: '/settings', label: '设置', prefixes: ['/settings'] },
] as const

const UTILITY_NAV = [
  { href: '/inbox', label: '动态' },
  { href: '/workbench/copilot', label: '问雷达' },
  { href: '/tasks', label: '后台任务' },
] as const

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  const currentUser = sessionUser(session)

  return (
    <>
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <HeaderScrollState />
      <header className="site-header">
        <SiteBrand />

        <nav className="site-nav">
          {currentUser ? (
            <>
              <div className="nav-primary">
                {PRIMARY_NAV.map((item) => (
                  <NavLink key={item.href} href={item.href} activePrefixes={[...item.prefixes]}>
                    {item.label}
                  </NavLink>
                ))}
              </div>
              <div className="nav-utilities">
                <CommandPalette compact />
                <NavLink
                  href="/inbox"
                  className="icon-btn inbox-button"
                  aria-label="动态"
                  title="动态"
                >
                  <Icon name="bell" />
                  <Suspense fallback={null}>
                    <UnreadBadge userId={Number(currentUser.id)} />
                  </Suspense>
                </NavLink>
                <Link
                  className="icon-btn"
                  href="/workbench/copilot"
                  aria-label="问雷达"
                  title="问雷达"
                >
                  <Icon name="chat" />
                </Link>
                <JobsIndicator compact />
                <ActivityHeartbeat />
                <ThemeToggle compact />
                <span className="nav-user">{currentUser.login}</span>
                <form action={signOutAction}>
                  <button className="link-button" type="submit">
                    退出
                  </button>
                </form>
              </div>
              <div className="nav-mobile">
                <MobileNav
                  primary={PRIMARY_NAV.map((item) => ({
                    href: item.href,
                    label: item.label,
                    prefixes: [...item.prefixes],
                  }))}
                  utilities={UTILITY_NAV.map((item) => ({ href: item.href, label: item.label }))}
                  user={currentUser.login}
                  appearance={<ThemeToggle />}
                  signOut={
                    <form action={signOutAction}>
                      <button className="link-button" type="submit">
                        退出登录
                      </button>
                    </form>
                  }
                />
              </div>
            </>
          ) : (
            <NavLink href="/login">登录</NavLink>
          )}
        </nav>
      </header>

      {currentUser && isDemoLogin(currentUser.login) ? (
        <div className="notice demo-banner">
          演示账号只读：反馈、订阅、设置和生成任务已禁用，浏览和搜索不受影响。
        </div>
      ) : null}

      <Suspense fallback={null}>
        <ReadonlyNotice />
      </Suspense>

      <main className="site-main" id="main" tabIndex={-1}>
        {children}
      </main>

      {process.env.NODE_ENV !== 'production' ? <Script src="/dev-sw-cleanup.js" /> : null}
    </>
  )
}
