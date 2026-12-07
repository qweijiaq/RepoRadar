import { expect, test, type Page } from '@playwright/test'
import { loginAsDemo } from './helpers'

// 两个新信号源的 e2e：feed 的「依赖 N 个相同库」证据 chip，和详情页的「找相似（共同 star 者）」。
// 依赖的数据全部来自 `pnpm radar demo-seed`：
//   - repo_manifests：shadcn-ui/ui 与 vercel/next.js 共享 react / zod / next 三个运行依赖；
//   - repo_stargazers：25 个共同 star 者，刚好过 COSTAR_MIN_SHARED(20) 门槛。
// 数据没跑过 demo-seed 时 `test.skip`（不 fail），因为干净的库上这两块本来就该是空态。
// 「找相似」区块还需要 RADAR_CO_STAR=1 才渲染，未开时同样跳过。
//
// 两个页面都是 RSC 流式渲染：URL 跳转完成时正文可能还没到，所以「区块存不存在」的判断
// 必须等页面上**位于目标区块之后**的稳定锚点出现后再做，否则会把「内容还没到」误判成
// 「功能没开」而假跳过。

const READY_TIMEOUT = 30_000

test.beforeAll(async ({ browser }) => {
  // dev server 首次访问要现编译，先预热本文件涉及的页面，避免断言超时。
  const page = await browser.newPage()
  for (const path of ['/feed', '/r/colinhacks/zod']) {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 180_000 }).catch(() => {})
  }
  await page.close()
})

/** 以 seed 出来的只读 demo-radar 身份进入（依赖重合读的是它的 user_projects）。 */
async function loginAsSeedDemo(page: Page): Promise<void> {
  await page.goto('/login', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '以演示账号进入' }).click()
  await expect(page).toHaveURL(/\/feed/, { timeout: READY_TIMEOUT })
}

test('feed shows the dependency-overlap evidence chip', async ({ page }) => {
  await loginAsSeedDemo(page)
  // `#radar-gems` 紧跟在 `#radar-deps` 之后且无条件渲染；它可见即说明 feed 正文
  // （含依赖区块的位置）已经到齐，此时判定 deps 区块缺失才是真的没有数据。
  await expect(page.locator('#radar-gems')).toBeVisible({ timeout: READY_TIMEOUT })

  const section = page.locator('#radar-deps')
  test.skip((await section.count()) === 0, '演示数据缺失（未执行 pnpm radar demo-seed），跳过依赖重合检查')

  await expect(section).toBeVisible({ timeout: READY_TIMEOUT })
  await expect(section.getByRole('heading', { name: '依赖重合' })).toBeVisible()

  // 区块可见即说明服务端已经渲染完这块，候选写没写入是稳定的；没有 vercel/next.js 候选
  // （老库没跑过新版 demo-seed 的 repo_manifests）时跳过，不把它当成回归。
  // 按卡片定位而不是取第一个 chip：候选按重合数排序，真实库里可能还有重合更多的仓库。
  const card = section
    .locator('article.opportunity-card')
    .filter({ has: section.getByRole('link', { name: 'vercel/next.js', exact: true }) })
  test.skip((await card.count()) === 0, '依赖索引里还没有 vercel/next.js 候选，跳过证据 chip 检查')

  // 演示数据里 shadcn-ui/ui 与 vercel/next.js 共享 3 个运行依赖，与库内重合数一致。
  await expect(card).toBeVisible({ timeout: READY_TIMEOUT })
  await expect(card.locator('.chip.used')).toHaveText('依赖 3 个相同库')
})

test('repo page offers co-star similar lookup', async ({ page }) => {
  // 「找相似」是写操作（走 assertWritable），必须用可写的本地演示账号而不是只读 demo-radar。
  await loginAsDemo(page)
  await page.goto('/r/colinhacks/zod', { waitUntil: 'domcontentloaded' })
  // `#verification` 在「找相似」之后渲染且始终存在；等它出现再判定区块是否存在，
  // 避免 RSC 正文尚未到达就把 RADAR_CO_STAR 开启的实例误判成关闭。
  await expect(page.locator('#verification')).toBeVisible({ timeout: READY_TIMEOUT })

  const section = page.locator('#similar-costar')
  test.skip((await section.count()) === 0, '未开启 RADAR_CO_STAR=1，跳过共同 star 者检查')

  await expect(section).toBeVisible({ timeout: READY_TIMEOUT })
  await expect(section.getByRole('heading', { name: '找相似（共同 star 者）' })).toBeVisible()

  const button = section.getByRole('button', { name: /找相似（共同 star 者）/ })
  await expect(button).toBeVisible()
  await button.click()

  // 按钮三态：排队中 → 计算中 → 结果/空态。没有 GitHub token、离线、命中限流或当日预算
  // 用完时服务端会走空态/错误态，这时只断言「已经从 idle 状态离开」，避免把环境问题当成回归。
  const results = section.locator('.similar-list li')
  const idleOrError = section
    .locator('p.muted')
    .filter({ hasText: /暂无可用的共同 star 者|计算失败|今日 star 抓取预算已用完|操作太频繁/ })

  await expect
    .poll(async () => (await results.count()) + (await idleOrError.count()), { timeout: 45_000 })
    .toBeGreaterThan(0)

  test.skip((await results.count()) === 0, '未取得共同 star 者结果（无 token/离线或样本不足），仅验证按钮可交互')

  // 演示样本是 25 个共同 star 者，结果项带「共享 25 个 star 者」证据。
  await expect(results.first()).toContainText(/共享 \d+ 个 star 者/)
})
