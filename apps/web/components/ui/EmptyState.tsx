import Link from 'next/link'
import type { IconName } from '@/components/ui/icon'
import { Icon } from '@/components/ui/icon'

/**
 * 统一空状态：图标 + 标题 + 一句说明 + 主行动。
 * 页面只负责给文案与动作，视觉由 .empty-state 原语保证一致。
 */
export function EmptyState({
  icon = 'radar',
  title,
  children,
  action,
  href,
  actionLabel,
}: {
  icon?: IconName
  title: string
  children?: React.ReactNode
  action?: React.ReactNode
  href?: string
  actionLabel?: string
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
      {action ?? (href && actionLabel ? (
        <Link className="btn solid small" href={href}>
          {actionLabel}
        </Link>
      ) : null)}
    </div>
  )
}
