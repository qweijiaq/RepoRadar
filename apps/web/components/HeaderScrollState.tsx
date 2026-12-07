'use client'

import { useEffect } from 'react'

/**
 * 给 sticky 头部加「已离开顶部」状态。只在穿过 8px 时切换，
 * 避免滚动中每个像素都写一次 class。
 */
export function HeaderScrollState() {
  useEffect(() => {
    const header = document.querySelector('.site-header')
    if (!header) return
    let raf = 0
    const apply = () => {
      raf = 0
      header.classList.toggle('is-scrolled', window.scrollY > 8)
    }
    apply()
    const onScroll = () => {
      if (raf) return
      raf = window.requestAnimationFrame(apply)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (raf) window.cancelAnimationFrame(raf)
    }
  }, [])

  return null
}
