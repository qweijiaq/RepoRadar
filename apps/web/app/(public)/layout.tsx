import Link from 'next/link'
import { SiteBrand } from '@/components/SiteBrand'
import { ThemeToggle } from '@/components/ThemeToggle'
import { HeaderScrollState } from '@/components/HeaderScrollState'
import { PublicMobileNav } from './public-mobile-nav'
import { GITHUB_URL } from './site-content'

const PUBLIC_ANCHORS = [
  { href: '/#features', label: '能力' },
  { href: '/#workflow', label: '工作流' },
  { href: '/#self-host', label: '自托管' },
  { href: '/#community', label: '建议排期' },
  { href: '/#timeline', label: '迭代' },
] as const

/**
 * 公开页布局：首页、隐私、条款共用。
 * 这里刻意不读会话，让没有数据库/登录态的页面也能保持简单。
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  // 推广实例只提供只读演示；自托管完整实例仍然直接进入自己的雷达。
  const promoMode = process.env.RADAR_PROMO_MODE === '1'

  return (
    <>
      <a className="skip-link" href="#main">
        跳到主要内容
      </a>
      <HeaderScrollState />
      <header className="site-header">
        <SiteBrand />
        <nav className="site-nav">
          <div className="nav-primary nav-anchors">
            {PUBLIC_ANCHORS.map((item) => (
              <Link className="nav-link" href={item.href} key={item.href}>
                {item.label}
              </Link>
            ))}
            <a className="nav-link nav-github" href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub ↗
            </a>
          </div>
          <Link
            className="btn small solid lp-nav-cta"
            href={promoMode ? '/login' : '/workbench/integrations'}
          >
            {promoMode ? '只读演示' : '打开项目副驾'}
          </Link>
          <div className="nav-utilities">
            <ThemeToggle compact />
          </div>
          <div className="nav-mobile">
            <PublicMobileNav
              items={[
                ...PUBLIC_ANCHORS.map((item) => ({ href: item.href, label: item.label })),
                { href: GITHUB_URL, label: 'GitHub', external: true },
              ]}
            />
          </div>
        </nav>
      </header>

      <main className="site-main" id="main" tabIndex={-1}>
        {children}
      </main>
    </>
  )
}
