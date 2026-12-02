'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '@/lib/use-focus-trap'

interface ConfirmDialogProps {
  action: (formData: FormData) => void | Promise<void>
  fields?: Record<string, string>
  triggerLabel: string
  triggerClassName?: string
  title: string
  description: string
  confirmLabel: string
}

export function ConfirmDialog({
  action,
  fields = {},
  triggerLabel,
  triggerClassName = 'btn quiet',
  title,
  description,
  confirmLabel,
}: ConfirmDialogProps) {
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const submitRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useId()

  useEffect(() => setMounted(true), [])
  useFocusTrap(open, dialogRef, () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  function confirm() {
    setOpen(false)
    submitRef.current?.click()
  }

  return (
    <>
      <form action={action}>
        {Object.entries(fields).map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
        <button type="button" className={triggerClassName} onClick={() => setOpen(true)}>
          {triggerLabel}
        </button>
        <button ref={submitRef} type="submit" hidden />
      </form>

      {mounted && open
        ? createPortal(
            <div
              className="ui-dialog-scrim"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setOpen(false)
              }}
            >
              <div
                ref={dialogRef}
                className="ui-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
              >
                <h2 id={titleId}>{title}</h2>
                <p>{description}</p>
                <div className="ui-dialog-actions">
                  <button type="button" className="btn quiet" onClick={() => setOpen(false)}>
                    取消
                  </button>
                  <button type="button" className="btn danger" onClick={confirm}>
                    {confirmLabel}
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
