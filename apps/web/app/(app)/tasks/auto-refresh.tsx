'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

export function JobAutoRefresh() {
  const router = useRouter()

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden) return
      router.refresh()
    }, 5000)
    return () => window.clearInterval(timer)
  }, [router])

  return null
}
