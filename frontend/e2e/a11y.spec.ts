import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const axeSource = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8')

/** Esegue axe (WCAG 2.0/2.1 A e AA, incluso color-contrast) sulla pagina. */
async function axeViolations(page: Page) {
  await page.addScriptTag({ content: axeSource })
  return page.evaluate(async () => {
    // @ts-expect-error axe iniettato a runtime
    const res = await window.axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    })
    return res.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      nodes: v.nodes.map((n) => ({ target: n.target.join(' '), summary: n.failureSummary })),
    }))
  })
}

test.describe('accessibilità (axe)', () => {
  let projectId: string

  test.beforeAll(async ({ request }) => {
    const res = await request.post('/api/cases/', {
      data: { name: 'E2E a11y', description: 'controllo accessibilità', solver: 'simpleFoam' },
    })
    expect(res.ok()).toBeTruthy()
    projectId = (await res.json()).id
  })

  test('dashboard e impostazioni non hanno violazioni', async ({ page }) => {
    for (const path of ['/', '/settings']) {
      await page.goto(path)
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(800)
      expect(await axeViolations(page)).toEqual([])
    }
  })

  test('le pagine del progetto non hanno violazioni in tema scuro', async ({ page }) => {
    for (const path of ['geometry', 'mesh', 'physics', 'boundary-conditions', 'runs', 'results', 'files']) {
      await page.goto(`/projects/${projectId}/${path}`)
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(800)
      expect(await axeViolations(page)).toEqual([])
    }
  })

  test('tema chiaro e lingua inglese non introducono violazioni', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => {
      localStorage.setItem('openfoam-theme', 'light')
      localStorage.setItem('openfoam-lang', 'en')
    })
    await page.goto('/settings')
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(800)
    await expect(page.getByText('Settings')).toBeVisible()
    expect(await axeViolations(page)).toEqual([])

    await page.goto(`/projects/${projectId}/mesh`)
    await page.waitForLoadState('domcontentloaded')
    await page.waitForTimeout(800)
    expect(await axeViolations(page)).toEqual([])
  })
})
