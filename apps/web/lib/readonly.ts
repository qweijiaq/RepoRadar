import { headers } from 'next/headers'
import { redirect } from 'next/navigation'

export const DEMO_LOGIN = 'demo-radar'

export function isDemoLogin(login: string | null | undefined): boolean {
  return (login ?? '').trim().toLowerCase() === DEMO_LOGIN
}

export async function readonlySourcePath(): Promise<string | null> {
  const headerList = await headers()
  const referer = headerList.get('referer')
  if (!referer) return null
  let url: URL
  try {
    url = new URL(referer)
  } catch {
    return null
  }
  if (url.host !== headerList.get('host')) return null
  const path = `${url.pathname}${url.search}`
  return /^\/(?!\/)/.test(path) ? path : null
}

/**
 * 演示账号只读：所有写操作统一跳回首页并带提示。
 * 演示账号没有 GitHub token，但本地反馈/订阅/设置仍然会写库，所以在这里拦。
 */
export function assertWritable(login: string | null | undefined, sourcePath?: string | null): void {
  if (isDemoLogin(login))
    redirect(
      '/feed?demo=readonly' + (sourcePath ? `&from=${encodeURIComponent(sourcePath)}` : ''),
    )
}
