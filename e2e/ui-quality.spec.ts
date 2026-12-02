import { expect, test } from '@playwright/test'
import { loginAsDemo } from './helpers'

test.beforeEach(async ({ page }) => {
  await loginAsDemo(page)
})

test('theme toggle persists and stays in sync with settings', async ({ page }) => {
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme-mode', 'auto')

  await page.getByRole('button', { name: '切换到深色模式' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(html).toHaveAttribute('data-theme-mode', 'dark')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.goto('/settings#appearance')
  await page.getByRole('radio', { name: /^浅色/ }).click()
  await expect(html).toHaveAttribute('data-theme', 'light')
  await expect(html).toHaveAttribute('data-theme-mode', 'light')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'light')
})

test('settings rail navigates and marks the active section', async ({ page }) => {
  await page.goto('/settings')
  const nav = page.getByRole('navigation', { name: '设置分区' })
  const appearance = nav.getByRole('link', { name: '外观' })

  await appearance.click()
  await expect(page).toHaveURL(/#appearance$/)
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible()
  await expect(appearance).toHaveAttribute('aria-current', 'true')
})

test('skip link and command palette keyboard flow', async ({ page }) => {
  await page.goto('/feed')

  await page.keyboard.press('Tab')
  const skip = page.getByRole('link', { name: '跳到主要内容' })
  await expect(skip).toBeFocused()
  await skip.press('Enter')
  await expect(page).toHaveURL(/#main$/)

  const trigger = page.getByRole('button', { name: '搜索（⌘K）' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '搜索' })
  await expect(dialog).toBeVisible()

  const input = page.getByPlaceholder('搜索仓库、页面…')
  await expect(input).toBeFocused()
  await input.fill('zzzzzz-no-result')
  await page.keyboard.press('Tab')
  await expect(input).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(trigger).toBeFocused()
})
