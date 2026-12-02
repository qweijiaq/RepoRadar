'use client'

import { useEffect, useState } from 'react'

export interface SettingsNavGroup {
  label: string
  items: Array<{ id: string; label: string }>
}

export function SettingsNav({ groups }: { groups: SettingsNavGroup[] }) {
  const [active, setActive] = useState(groups[0]?.items[0]?.id ?? '')

  useEffect(() => {
    const targets = groups
      .flatMap((group) => group.items)
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => Boolean(element))

    if (targets.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActive(entry.target.id)
            break
          }
        }
      },
      { rootMargin: '-18% 0px -68% 0px', threshold: 0 },
    )

    targets.forEach((target) => observer.observe(target))
    return () => observer.disconnect()
  }, [groups])

  return (
    <aside className="settings-rail">
      <nav className="settings-nav" aria-label="设置分区">
        {groups.map((group) => (
          <div className="settings-nav-group" key={group.label}>
            <p>{group.label}</p>
            {group.items.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                aria-current={active === item.id ? 'true' : undefined}
                onClick={() => setActive(item.id)}
              >
                {item.label}
              </a>
            ))}
          </div>
        ))}
      </nav>
    </aside>
  )
}
