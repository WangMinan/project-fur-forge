import { expect, test, type Locator, type Page } from '@playwright/test'
import { publicBaseURL } from '../e2e/helpers/auth'
import { seedPublicCatalog } from '../e2e/helpers/public-catalog'

async function hydrated(page: Page) {
  await page.waitForFunction(() => Boolean((document.getElementById('__nuxt') as HTMLElement & { __vue_app__?: unknown })?.__vue_app__))
}

async function swipe(stage: Locator, direction: 'next' | 'prev') {
  await stage.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: 220, clientY: 200 })
  await stage.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: direction === 'next' ? 80 : 340, clientY: 215 })
}

test('作品详情支持 PhotoSwipe 点图放大、与滑动切图无冲突及 motion-v 缩略图选中框', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await seedPublicCatalog(page, [
    {
      slug: 'e2e-public-motion-multi-gallery',
      characterName: '霜狼多图',
      photos: [
        { alt: '正面照', width: 2400, height: 3200 },
        { alt: '侧面照', width: 3200, height: 2400 },
        { alt: '背面照', width: 2400, height: 2400 },
      ],
    },
    {
      slug: 'e2e-public-motion-single-gallery',
      characterName: '晴犬单图',
      photos: [{ alt: '唯一主图', width: 2400, height: 3200 }],
    },
  ])

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto(`${publicBaseURL}/works/e2e-public-motion-multi-gallery`)
    await hydrated(page)

    const stage = page.locator('.work-gallery__stage')
    const thumbs = page.locator('.work-gallery__thumb')
    const zoomButton = page.locator('.work-gallery__zoom-btn')

    // motion-v 选中框仅位于当前激活缩略图，快速连续切换可中断并落位准确。
    await expect(thumbs.nth(0).locator('.work-gallery__thumb-frame')).toHaveCount(1)
    await expect(page.locator('.work-gallery__thumb-frame')).toHaveCount(1)
    await thumbs.nth(2).click()
    await thumbs.nth(1).click()
    await expect(thumbs.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await expect(thumbs.nth(1).locator('.work-gallery__thumb-frame')).toHaveCount(1)
    await expect(page.locator('.work-gallery__thumb-frame')).toHaveCount(1)

    // 触控横滑只切图，不误触 PhotoSwipe 放大。
    await swipe(stage, 'next')
    await expect(thumbs.nth(2)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.pswp--open')).toHaveCount(0)

    // 键盘回车从放大按钮打开 PhotoSwipe，内切下一张同步缩略图，Esc 关闭并归还焦点。
    await zoomButton.focus()
    await expect(zoomButton).toBeFocused()
    await zoomButton.press('Enter')
    await expect(page.locator('.pswp--open')).toBeVisible()
    await expect(page.locator('.pswp--open')).toBeFocused()
    await page.keyboard.press('ArrowLeft')
    await expect(thumbs.nth(1)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(page.locator('.pswp--open')).toHaveCount(0)
    await expect(zoomButton).toBeFocused()

    // 减少动态效果下仍可正常点图打开并关闭，且无横向溢出。
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await stage.click({ position: { x: 80, y: 80 } })
    await expect(page.locator('.pswp--open')).toBeVisible()
    await expect(page.locator('.pswp--open')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(page.locator('.pswp--open')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  }

  // 单图详情同样支持点图放大。
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(`${publicBaseURL}/works/e2e-public-motion-single-gallery`)
  await hydrated(page)
  await page.locator('.work-gallery__zoom-btn').click()
  await expect(page.locator('.pswp--open')).toBeVisible()
  await expect(page.locator('.pswp--open')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.pswp--open')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('图库放大模块加载失败时保留主图并报告状态', async ({ page }) => {
  await seedPublicCatalog(page, [{
    slug: 'e2e-public-lightbox-load-failure',
    characterName: '图库回退',
    photos: [{ alt: '公开主图' }],
  }])
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`${publicBaseURL}/works/e2e-public-lightbox-load-failure`)
  await hydrated(page)
  await page.route('**/_nuxt/**', route => (
    route.request().resourceType() === 'script' ? route.abort() : route.continue()
  ))

  const gallery = page.getByTestId('work-gallery')
  await gallery.getByRole('button').press('Enter')
  await expect(gallery.getByRole('status')).toHaveText('图片暂时无法加载')
  await expect(gallery.getByRole('img', { name: '公开主图' })).toBeVisible()
  await expect(page.locator('.pswp--open')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('作品与领养目录搜索筛选与清除复用同一列表容器以支持 AutoAnimate 补位', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await seedPublicCatalog(page, [
    { slug: 'e2e-public-reflow-alpha', characterName: '星尘小狐', purpose: 'adoption', adoptionStatus: 'available', photos: [{ alt: '星尘' }], adoptionCover: { alt: '星尘封面', width: 1600, height: 900 } },
    { slug: 'e2e-public-reflow-beta', characterName: '云朵柴犬', purpose: 'adoption', adoptionStatus: 'available', photos: [{ alt: '云朵' }], adoptionCover: { alt: '云朵封面', width: 1600, height: 900 } },
    { slug: 'e2e-public-reflow-gamma', characterName: '星尘雪狼', purpose: 'adoption', adoptionStatus: 'available', photos: [{ alt: '雪狼' }], adoptionCover: { alt: '雪狼封面', width: 1600, height: 900 } },
  ])

  await page.setViewportSize({ width: 1440, height: 900 })

  for (const catalog of [
    { path: '/works', gridSelector: '.works-grid', itemSelector: '.works-grid__item' },
    { path: '/adoptions', gridSelector: '.adoptions-page__grid', itemSelector: '.adoptions-page__grid > li' },
  ]) {
    await page.goto(`${publicBaseURL}${catalog.path}`)
    await hydrated(page)
    await expect(page.locator(catalog.itemSelector)).toHaveCount(3)

    await page.evaluate((selector) => {
      ;(window as Window & { __catalogGridRef?: Element | null }).__catalogGridRef = document.querySelector(selector)
    }, catalog.gridSelector)

    const gridBeforeOpen = await page.locator(catalog.gridSelector).boundingBox()
    expect(gridBeforeOpen).not.toBeNull()

    await page.locator('.catalog-search__trigger').click()
    const searchbox = page.getByRole('searchbox')
    await expect(searchbox).toBeVisible()
    const gridAfterOpen = await page.locator(catalog.gridSelector).boundingBox()
    expect(gridAfterOpen).not.toBeNull()
    expect(Math.abs(gridAfterOpen!.y - gridBeforeOpen!.y)).toBeLessThanOrEqual(0.5)

    // 收起与再次展开搜索框均不得引起下方列表垂直抖动。
    await page.locator('.catalog-search__trigger').click()
    const gridAfterClose = await page.locator(catalog.gridSelector).boundingBox()
    expect(gridAfterClose).not.toBeNull()
    expect(Math.abs(gridAfterClose!.y - gridBeforeOpen!.y)).toBeLessThanOrEqual(0.5)

    await page.locator('.catalog-search__trigger').click()
    await searchbox.fill('星尘')
    await searchbox.press('Enter')

    await expect(page.locator(catalog.itemSelector)).toHaveCount(2)
    expect(await page.evaluate((selector) => (
      document.querySelector(selector) === (window as Window & { __catalogGridRef?: Element | null }).__catalogGridRef
    ), catalog.gridSelector)).toBe(true)

    await page.getByRole('link', { name: '清除搜索' }).click()
    await expect(page.locator(catalog.itemSelector)).toHaveCount(3)
    expect(await page.evaluate((selector) => (
      document.querySelector(selector) === (window as Window & { __catalogGridRef?: Element | null }).__catalogGridRef
    ), catalog.gridSelector)).toBe(true)
  }

  expect(errors).toEqual([])
})

test('手机端打开搜索时点击导航栏与语言菜单，导航优先级最高且不被搜索毛玻璃遮挡', async ({ browser }) => {
  test.setTimeout(90_000)
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'zh-CN',
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await seedPublicCatalog(page, [
      { slug: 'e2e-public-mobile-search-nav', characterName: '星尘小犬', photos: [{ alt: '出厂照', width: 2400, height: 3200 }] },
    ])
    await page.goto(`${publicBaseURL}/works`)
    await hydrated(page)

    const header = page.getByTestId('public-header')
    const searchTrigger = page.locator('.catalog-search__trigger')
    const mobileSearch = page.locator('.catalog-search__mobile')

    await searchTrigger.tap()
    await expect(page.locator('.catalog-search__mobile:popover-open')).toBeVisible()

    const headerBox = await header.boundingBox()
    const searchBox = await mobileSearch.boundingBox()
    expect(headerBox).not.toBeNull()
    expect(searchBox).not.toBeNull()
    expect(searchBox!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1)

    // 点击导航菜单按钮时，搜索弹层立即让位关闭，导航抽屉位于最顶层且无遮挡。
    await page.getByRole('button', { name: '打开导航' }).tap()
    await expect(page.locator('.catalog-search__mobile:popover-open')).toHaveCount(0)
    const mobileNav = page.getByTestId('public-mobile-nav')
    await expect(mobileNav).toBeVisible()
    const topElementInNav = await page.evaluate(() => {
      const target = document.elementFromPoint(195, 320)
      return Boolean(target?.closest('[data-testid="public-mobile-nav"]'))
    })
    expect(topElementInNav).toBe(true)

    await page.getByRole('button', { name: '关闭导航' }).tap()
    await expect(mobileNav).toBeHidden()

    // 再次打开搜索后点击语言按钮，同样由导航语言菜单接管，搜索立即关闭。
    await searchTrigger.tap()
    await expect(page.locator('.catalog-search__mobile:popover-open')).toBeVisible()
    await page.getByRole('button', { name: '选择语言' }).tap()
    await expect(page.locator('.catalog-search__mobile:popover-open')).toHaveCount(0)
    await expect(page.locator('#language-options')).toBeVisible()

    expect(errors).toEqual([])
  }
  finally {
    await context.close()
  }
})

test('关于我们页面标题层级统一、工作室与制作范围同侧左对齐且右侧留白', async ({ page }) => {
  test.setTimeout(90_000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${publicBaseURL}/about`)
  await hydrated(page)

  const factsTitle = page.locator('#about-facts-title')
  const scopeTitle = page.locator('#about-scope-title')
  const contactTitle = page.locator('#about-contact-title')

  const headingMetrics = await Promise.all([factsTitle, scopeTitle, contactTitle].map(locator => (
    locator.evaluate((el) => {
      const style = getComputedStyle(el)
      return { fontSize: style.fontSize, fontWeight: style.fontWeight }
    })
  )))
  expect(headingMetrics[0]).toEqual(headingMetrics[1])
  expect(headingMetrics[0]).toEqual(headingMetrics[2])

  const titleGroupBox = await page.locator('.about-masthead__title-group').boundingBox()
  const factsBox = await page.getByTestId('about-facts').boundingBox()
  const scopeBox = await page.getByTestId('about-scope').boundingBox()
  const contactIntroBox = await page.locator('.about-contact__intro').boundingBox()
  const contactDirBox = await page.locator('.about-contact__directory').boundingBox()

  expect(titleGroupBox && factsBox && scopeBox && contactIntroBox && contactDirBox).toBeTruthy()
  // 标题区、工作室、制作范围、联系我们共享同一左对齐基准线。
  expect(Math.abs(factsBox!.x - titleGroupBox!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(scopeBox!.x - titleGroupBox!.x)).toBeLessThanOrEqual(1)
  expect(Math.abs(contactIntroBox!.x - titleGroupBox!.x)).toBeLessThanOrEqual(1)
  // 工作室与制作范围同侧上下排列，右侧留白。
  expect(scopeBox!.y).toBeGreaterThan(factsBox!.y + factsBox!.height - 1)
  expect(factsBox!.x + factsBox!.width).toBeLessThan(1440 * 0.65)
  expect(scopeBox!.x + scopeBox!.width).toBeLessThan(1440 * 0.65)
  // 联系介绍与联系目录顶部齐平，桌面端隐藏冗余小标签，移动端保留原样式。
  expect(Math.abs(contactIntroBox!.y - contactDirBox!.y)).toBeLessThanOrEqual(2)
  await expect(page.locator('.about-contact__label')).toBeHidden()

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 390) {
      await expect(page.locator('.about-contact__label')).toBeVisible()
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  }

  expect(errors).toEqual([])
})
