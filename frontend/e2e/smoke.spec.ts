import { test, expect } from '@playwright/test'

test('app shell renders', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/OpenFOAM/i)
})

test('workspace route loads without crash', async ({ page }) => {
  await page.goto('/')
  // The three-panel layout mounts a canvas container for the viewport.
  await expect(page.locator('canvas, [data-testid="viewport"]').first()).toBeVisible({ timeout: 15000 })
})