import Link from 'next/link'
import { SiteBrand } from '@/components/SiteBrand'
import { ThemeToggle } from '@/components/ThemeToggle'
import { GITHUB_URL } from './site-content'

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
      <header className="site-header">
        <SiteBrand />
        <nav className="site-nav">
          <Link className="nav-link" href="/#features">
            能力
          </Link>
          <Link className="nav-link" href="/#workflow">
            工作流
          </Link>
          <Link className="nav-link" href="/#self-host">
            自托管
          </Link>
          <Link className="nav-link" href="/#community">
            建议排期
          </Link>
          <Link className="nav-link" href="/#timeline">
            迭代
          </Link>
          <a className="nav-link nav-github" href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub ↗
          </a>
          <Link
            className="btn small solid lp-nav-cta"
            href={promoMode ? '/login' : '/workbench/integrations'}
          >
            {promoMode ? '只读演示' : '打开项目副驾'}
          </Link>
          <div className="nav-utilities">
            <ThemeToggle compact />
          </div>
        </nav>
      </header>

      <main className="site-main" id="main" tabIndex={-1}>
        {children}
      </main>
    </>
  )
}
