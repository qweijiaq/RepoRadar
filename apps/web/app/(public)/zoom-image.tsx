'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '@/lib/use-focus-trap'

/**
 * 官网截图统一用可点击放大的图片。
 * 小尺寸只负责吸引注意，原图在遮罩层里按浏览器宽度展示，避免看不清文字。
 */
export function ZoomImage({
  src,
  fullSrc,
  alt,
  width,
  height,
  priority = false,
  className = '',
}: {
  src: string
  fullSrc?: string
  alt: string
  width: number
  height: number
  priority?: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const lightboxRef = useRef<HTMLDivElement>(null)
  const lightboxSrc = fullSrc ?? src

  useFocusTrap(open, lightboxRef, () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previousOverflow
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        className={`lp-zoom-trigger ${className}`.trim()}
        onClick={() => setOpen(true)}
        aria-label={`放大查看：${alt}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          width={width}
          height={height}
          loading={priority ? 'eager' : 'lazy'}
          fetchPriority={priority ? 'high' : 'auto'}
          decoding="async"
        />
        <span className="lp-zoom-hint" aria-hidden="true">
          点击放大
        </span>
      </button>

      {open
        ? createPortal(
            <div
              ref={lightboxRef}
              className="lp-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={alt}
              tabIndex={-1}
              onClick={() => setOpen(false)}
            >
              <button
                type="button"
                className="lp-lightbox-close"
                onClick={() => setOpen(false)}
                aria-label="关闭大图"
              >
                ×
              </button>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={lightboxSrc} alt={alt} onClick={(event) => event.stopPropagation()} />
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
