'use client'

import { useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

export function ReadonlyNotice() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (params.get('demo') !== 'readonly') return

    setVisible(true)
    const next = new URLSearchParams(params.toString())
    next.delete('demo')
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })

    const timer = window.setTimeout(() => setVisible(false), 4200)
    return () => window.clearTimeout(timer)
  }, [params, pathname, router])

  if (!visible) return null

  return (
    <div className="query-toast readonly-toast" role="status">
      演示账号为只读模式，写操作已禁用。
    </div>
  )
}
