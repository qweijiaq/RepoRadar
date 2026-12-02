'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function NavLink({
  href,
  activePrefixes,
  className = 'nav-link',
  children,
  ...rest
}: React.ComponentProps<typeof Link> & { activePrefixes?: string[] }) {
  const pathname = usePathname()
  const prefixes = activePrefixes ?? [href]
  const active = prefixes.some(
    (prefix) =>
      pathname === prefix || (prefix !== '/' && Boolean(pathname?.startsWith(`${prefix}/`))),
  )
  return (
    <Link
      href={href}
      className={active ? `${className} active` : className}
      aria-current={active ? 'page' : undefined}
      {...rest}
    >
      {children}
    </Link>
  )
}
