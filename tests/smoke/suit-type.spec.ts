import { expect, test } from '@playwright/test'
import { adminBaseURL, loginAsAdmin, publicBaseURL } from '../e2e/helpers/auth'
import { seedPublicCatalog } from '../e2e/helpers/public-catalog'
import { smallStudioPng } from '../e2e/helpers/fake-media'

test('published suit changes reach public details, filters and hidden rows', async ({ page }, info) => {
  await loginAsAdmin(page)
  await seedPublicCatalog(page, [{
    slug: 'e2e-public-suit', characterName: '兽装类型样例', purpose: 'adoption', adoptionStatus: 'adopted',
    photos: [{ alt: '测试作品' }],
  }])
  const list = adminBaseURL + '/admin/works'
  const detail = publicBaseURL + '/works/e2e-public-suit'
  await page.goto(list)
  await page.getByRole('link', { name: '兽装类型样例' }).click()
  const select = page.getByRole('combobox', { name: '兽装类型' })
  await expect(select).toContainText('不展示')
  const editor = page.url()
  for (const value of ['半装', '不展示']) {
    await page.goto(editor)
    await select.click()
    await page.getByRole('option', { name: value, exact: true }).click()
    await page.getByRole('button', { name: '保存修改', exact: true }).click()
    await expect(page.getByText('修改已保存，公开端已更新。')).toBeVisible()
    await page.goto(detail)
    await expect(page.getByRole('heading', { name: '兽装类型样例' })).toBeVisible()
    await expect(page.getByText('兽装类型', { exact: true })).toHaveCount(value === '半装' ? 1 : 0)
    if (value === '半装') await expect(page.getByText(value, { exact: true })).toBeVisible()
    await page.goto(list)
    await select.click()
    await page.getByRole('option', { name: value, exact: true }).click()
    await expect(page.getByRole('link', { name: '兽装类型样例' })).toBeVisible()
    await page.screenshot({ path: info.outputPath('work-list.png') })
  }
})

test('website suit defaults to full, persists partial and can be corrected in admin', async ({ page }, info) => {
  await loginAsAdmin(page)
  await page.goto(publicBaseURL + '/commission/apply')
  const select = page.getByRole('combobox', { name: /兽装类型/u })
  await expect(select).toHaveAttribute('aria-haspopup', 'listbox')
  await expect(select).toContainText('全装')
  await select.click()
  await expect(page.getByRole('listbox')).toBeVisible()
  await page.screenshot({ path: info.outputPath('apply.png') })
  await page.getByRole('option', { name: '半装', exact: true }).click()
  for (const [field, value] of Object.entries({ nickname: '类型测试', species: '犬', qq: '86112231', height: '170', weight: '65' })) {
    await page.locator('#commission-' + field).fill(value)
  }
  await page.locator('input[type="file"]').setInputFiles({ name: 'reference.png', mimeType: 'image/png', buffer: smallStudioPng() })
  await page.getByLabel(/已年满 18 周岁/u).check()
  await page.getByLabel(/已阅读《隐私政策》/u).check()
  const submitted = page.waitForResponse(r => r.url().endsWith('/commission-submissions'))
  await page.getByRole('button', { name: '确认提交', exact: true }).click()
  expect((await submitted).status()).toBe(201)
  await page.goto(adminBaseURL + '/admin/commissions')
  await select.click()
  await page.getByRole('option', { name: '半装', exact: true }).click()
  await page.getByRole('link', { name: '类型测试', exact: true }).click()
  await expect(page.getByRole('heading', { name: '申请与联系' })).toBeVisible()
  await expect(page.getByText('半装', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '编辑资料', exact: true }).click()
  await select.click()
  await expect(page.getByRole('option', { name: '未填写' })).toHaveCount(0)
  await page.getByRole('option', { name: '全装', exact: true }).click()
  await page.getByLabel('称呼', { exact: true }).fill('修改后')
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 940 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('editor-' + width + '.png') })
  }
  await page.getByRole('button', { name: '保存资料', exact: true }).click()
  await expect(page.getByText('申请资料已保存。')).toBeVisible()
  await page.reload()
  await expect(page.getByText('修改后', { exact: true })).toBeVisible()
  await expect(page.getByText('全装', { exact: true })).toBeVisible()
})
