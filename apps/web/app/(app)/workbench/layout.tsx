'use client'

import { usePathname } from 'next/navigation'
import { WorkbenchTabs } from './workbench-tabs'

export default function WorkbenchLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  // 项目页现在是主入口，不再显示工作台 tabbar，避免和「项目」导航重复。
  const hideTabs = pathname === '/workbench/integrations'

  return (
    <>
      {hideTabs ? null : (
        <div className="workbench-tabbar">
          <WorkbenchTabs />
        </div>
      )}
      {children}
    </>
  )
}
