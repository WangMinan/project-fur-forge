import { expect, test, type Page } from '@playwright/test'
import { publicBaseURL } from '../e2e/helpers/auth'

async function hydrated(page: Page) {
  await page.waitForFunction(() => Boolean((document.getElementById('__nuxt') as HTMLElement & { __vue_app__?: unknown })?.__vue_app__))
}

async function stubClipboard(page: Page, mode: 'fail' | 'succeed') {
  await page.evaluate((nextMode) => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (nextMode === 'fail') {
            throw new Error('clipboard denied')
          }
          ;(window as Window & { __lastCopiedText?: string }).__lastCopiedText = text
        },
      },
    })
    document.execCommand = () => nextMode === 'succeed'
  }, mode)
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900, hasTouch: false },
  { name: 'mobile', width: 390, height: 844, hasTouch: true },
] as const) {
  test.describe(`复制邮箱动效（${viewport.name} ${viewport.width}px）`, () => {
    test.use({ hasTouch: viewport.hasTouch })

    test('真实复制成功切换勾选图标、失败保持原图标并支持键盘、触控与减少动态', async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))

      for (const path of ['/about', '/commission']) {
        await page.goto(`${publicBaseURL}${path}`)
        await hydrated(page)
        await stubClipboard(page, 'succeed')

        const button = page.getByRole('button', { name: '复制邮箱', exact: true })
        await button.scrollIntoViewIfNeeded()
        await expect(button).toHaveAttribute('data-copy-state', 'idle')
        await expect(button.locator('svg')).toHaveCount(1)

        const mark = button.locator('.email-actions__mark')
        const clip = button.locator('.email-actions__copy-clip')
        const check = button.locator('.email-actions__copy-check')
        await expect(clip).toHaveCSS('opacity', '1')
        await expect(check).toHaveCSS('opacity', '0')

        const boxBefore = await button.boundingBox()
        expect(boxBefore).not.toBeNull()

        if (viewport.hasTouch) {
          await button.tap()
        }
        else {
          await button.click()
        }

        await expect(button).toHaveAttribute('data-copy-state', 'copied')
        await expect(button).toHaveText('复制邮箱')
        await expect(mark).toHaveClass(/email-actions__mark--copied/u)
        await expect(check).toHaveCSS('opacity', '1')
        await expect(clip).toHaveCSS('opacity', '0')
        await expect(page.locator('.email-actions__feedback[role="status"]')).toBeVisible()

        const boxAfter = await button.boundingBox()
        expect(boxAfter).not.toBeNull()
        expect(Math.abs(boxAfter!.x - boxBefore!.x)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(boxAfter!.y - boxBefore!.y)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(boxAfter!.width - boxBefore!.width)).toBeLessThanOrEqual(0.5)
        expect(Math.abs(boxAfter!.height - boxBefore!.height)).toBeLessThanOrEqual(0.5)

        if (path === '/about') {
          await page.screenshot({ path: testInfo.outputPath(`copy-success-${viewport.name}.png`) })
        }

        // 3s 后自动恢复到 idle，图标回到剪贴板。
        await expect(button).toHaveAttribute('data-copy-state', 'idle', { timeout: 6_000 })
        await expect(mark).not.toHaveClass(/email-actions__mark--copied/u)
        await expect(clip).toHaveCSS('opacity', '1')
        await expect(check).toHaveCSS('opacity', '0')
        await expect(page.locator('.email-actions__feedback')).toHaveCount(0)

        // 键盘 Enter 触发复制成功且保留焦点。
        await button.focus()
        await expect(button).toBeFocused()
        await button.press('Enter')
        await expect(button).toHaveAttribute('data-copy-state', 'copied')
        await expect(button).toBeFocused()

        // 复制失败不显示勾选，并展示原有 alert 浮层。
        await stubClipboard(page, 'fail')
        await button.click()
        await expect(button).toHaveAttribute('data-copy-state', 'failed')
        await expect(mark).not.toHaveClass(/email-actions__mark--copied/u)
        await expect(clip).toHaveCSS('opacity', '1')
        await expect(check).toHaveCSS('opacity', '0')
        await expect(page.locator('.email-actions__feedback[role="alert"]')).toBeVisible()

        // prefers-reduced-motion: reduce 关闭过渡动画但保留即时状态切换。
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await stubClipboard(page, 'succeed')
        await button.click()
        await expect(button).toHaveAttribute('data-copy-state', 'copied')
        await expect(mark).toHaveCSS('transition-duration', '0s')
        await expect(clip).toHaveCSS('transition-duration', '0s')
        await expect(check).toHaveCSS('transition-duration', '0s')
        await expect(check).toHaveCSS('opacity', '1')
        await expect(clip).toHaveCSS('opacity', '0')
        await page.emulateMedia({ reducedMotion: 'no-preference' })

        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
      }

      expect(errors).toEqual([])
    })
  })
}
