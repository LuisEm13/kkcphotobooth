import { expect } from '@playwright/test'
const password = 'test-only-kkc-operator'
export async function unlock(page) {
  await page.getByLabel('Administrator password').fill(password)
  const confirm = page.getByLabel('Confirm password')
  if (await confirm.count()) await confirm.fill(password)
  await page.locator('form.admin-access button').click()
  await expect(page.getByText('Lock management', { exact: true })).toBeVisible()
}
