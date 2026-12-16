import { test, expect } from '@playwright/test'

test('app shell renders', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/OpenFOAM/i)
})

test('workspace route loads without crash', async ({ page, request }) => {
  const res = await request.post('/api/cases/', {
    data: { name: 'E2E smoke', description: '', solver: 'simpleFoam' },
  })
  expect(res.ok()).toBeTruthy()
  const { id } = await res.json()

  await page.goto(`/projects/${id}/geometry`)
  // Il workspace a tre pannelli: albero dei passi, viewport e pannello proprietà.
  await expect(page.getByText('Upload Geometria')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('aside')).toBeVisible()
})
