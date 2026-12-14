import { test, expect } from '@playwright/test'
import { unlock } from './admin'

test('frame editor controls stay aligned and the whole frame fits at 100%', async ({
  page,
}) => {
  await page.goto('/#setup=' + 'a'.repeat(64))
  await expect(page.getByText(/station is ready/)).toBeVisible()
  await page.goto('/frames/editor/00000000-0000-4000-8000-00000000000a')
  await unlock(page)
  await expect(page.getByLabel('Frame name')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)

  for (const [width, height] of [
    [1440, 900],
    [1280, 720],
    [1081, 768],
    [1024, 768],
    [768, 1024],
    [390, 844],
    [320, 680],
  ]) {
    await page.setViewportSize({ width, height })
    const layout = await page.evaluate(() => {
      const rect = (selector) =>
        document.querySelector(selector).getBoundingClientRect()
      const board = rect('.board')
      const viewport = rect('.viewport')
      const name = rect('.frame-meta input')
      const save = rect('.frame-meta button')
      const buttons = [...document.querySelectorAll('.editor-toolbar button')]
      return {
        fits: document.documentElement.scrollWidth <= innerWidth,
        aligned:
          name.height === save.height &&
          (innerWidth <= 520 || name.bottom === save.bottom),
        controls: buttons.every((button) => {
          const { width, height } = button.getBoundingClientRect()
          return (
            height === buttons[0].getBoundingClientRect().height &&
            (!button.title || width === height) &&
            height >= 40
          )
        }),
        centered:
          board.width > 0 &&
          board.height > 0 &&
          board.left >= viewport.left &&
          board.top >= viewport.top &&
          Math.abs(board.left + board.right - viewport.left - viewport.right) <
            2 &&
          Math.abs(board.top + board.bottom - viewport.top - viewport.bottom) <
            2,
      }
    })
    expect(layout, 'Editor at ' + width + 'px').toEqual({
      fits: true,
      aligned: true,
      controls: true,
      centered: true,
    })
  }
  await page.getByTitle('Zoom in').click()
  await expect(page.getByLabel('Zoom percentage')).toHaveText('125%')
  await expect(page.locator('.viewport')).toHaveJSProperty('scrollLeft', 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  )
})
