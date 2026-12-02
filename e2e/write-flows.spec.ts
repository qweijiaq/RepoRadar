import { expect, test, type Page } from '@playwright/test'
import { loginAsDemo } from './helpers'

// 写流程 e2e：feed 收藏 toggle、设置页外观保存、任务入队后状态在任务中心可见。
// 依赖 AUTH_DEV_MODE=1 的「本地演示登录」（playwright.config.ts 已注入），该账号可写；
// 演示账号（demo-radar）会被 assertWritable 拦截，不能用于本文件。

test.beforeAll(async ({ browser }) => {
  // 开发服务器首次访问路由时要现编译，先预热本文件涉及的页面，避免断言超时。
  const page = await browser.newPage()
  for (const path of ['/feed?tab=library', '/settings', '/workbench/issue']) {
    await page.goto(path, { waitUntil: 'domcontentloaded', timeout: 180_000 }).catch(() => {})
  }
  await page.close()
})

test.beforeEach(async ({ page }) => {
  await loginAsDemo(page)
})

function favoriteButtonFor(page: Page, repoName: string) {
  // 收藏写入会重排 feed，按仓库名定位卡片，不依赖顺序。
  return page
    .locator('article.repo-card')
    .filter({ has: page.getByRole('link', { name: repoName, exact: true }) })
    .getByRole('button', { name: /^(?:已)?收藏$/ })
}

test('feed favorite toggle saves and cancels', async ({ page }) => {
  await page.goto('/feed?tab=library')
  const firstCard = page.locator('article.repo-card').first()
  await expect(firstCard).toBeVisible()
  const repoName = (await firstCard.getByRole('link').first().textContent())?.trim()
  expect(repoName).toBeTruthy()

  const button = favoriteButtonFor(page, repoName!)
  await expect(button).toBeVisible()

  // 上一轮运行可能留下已收藏状态，先归一化回「未收藏」。
  if ((await button.textContent())?.trim() === '已收藏') {
    await button.click()
    await expect(button).toHaveText('收藏')
  }

  await button.click()
  await expect(button).toHaveText('已收藏')

  // 再次点击同一个按钮表示取消（apps/web/app/actions.ts submitFeedbackAction）。
  await button.click()
  await expect(button).toHaveText('收藏')
})

test('settings appearance selection persists across reloads', async ({ page }) => {
  await page.goto('/settings#appearance')
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible()

  const dark = page.getByRole('radio', { name: /^深色/ })
  await dark.click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'dark')
  await expect(dark).toHaveAttribute('aria-checked', 'true')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'dark')
  await expect(page.getByRole('radio', { name: /^深色/ })).toHaveAttribute('aria-checked', 'true')

  // 还原为跟随系统，避免影响后续断言。
  await page.getByRole('radio', { name: /^跟随系统/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme-mode', 'auto')
})

test('queued job shows its status in the task center', async ({ page }) => {
  await page.goto('/workbench/issue')
  const button = page.getByRole('button', { name: /生成本期周报|重新生成/ })
  await expect(button).toBeVisible()
  await button.click()

  // 入队成功跳 /tasks?job=<id>；没有配置模型时跳 /settings?llm=missing（跳过而非失败）。
  await expect(page).toHaveURL(/\/tasks\?job=\d+|\/settings\?llm=missing/, { timeout: 30_000 })
  test.skip(page.url().includes('/settings?llm=missing'), '环境未配置 AI 模型，跳过任务队列检查')

  // 任务行被高亮，状态可见（worker 不在跑时为排队中；本地有 worker 时可能已流转）。
  const row = page.locator('li.job-row.highlight')
  await expect(row).toBeVisible()
  await expect(row.getByText('生成技术周报')).toBeVisible()
  await expect(row.locator('.job-status')).toContainText(/排队中|运行中|已完成|失败/)

  // 清理：仍在排队/运行则取消，避免反复运行时堆积占用配额。
  const cancel = row.getByRole('button', { name: '取消' })
  if (await cancel.isVisible().catch(() => false)) {
    await cancel.click()
    await expect(page).toHaveURL(/\/tasks/)
    await expect(
      page.locator('li.job-row').first().locator('.job-status.cancelled'),
    ).toBeVisible()
  }
})
