'use client'

import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { useFormStatus } from 'react-dom'

interface SubmitButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  children: ReactNode
  pendingLabel?: ReactNode
  busyLabel?: string
}

/**
 * 提交按钮：useFormStatus 只对 form 的直接子组件生效，所以凡是放进 <form> 的
 * 提交按钮都应换成本组件，才能拿到 pending 并禁掉重复提交。
 */
export function SubmitButton({
  children,
  pendingLabel,
  busyLabel = '处理中',
  className = 'btn',
  disabled,
  ...props
}: SubmitButtonProps) {
  const { pending } = useFormStatus()
  return (
    <button
      {...props}
      type="submit"
      className={className}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
    >
      {pending ? (
        <>
          <span className="btn-spinner" aria-hidden="true" />
          <span className="sr-only">{busyLabel}</span>
          <span aria-hidden="true">{pendingLabel ?? children}</span>
        </>
      ) : (
        children
      )}
    </button>
  )
}
