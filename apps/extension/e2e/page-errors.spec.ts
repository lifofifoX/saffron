import { expect, test } from '@playwright/test'
import { launchProfile } from './fixtures'

// Closing a profile fails the test whose pages of Saffron's raised an error nothing handled. This
// one raises each kind in the popup, a thrown error and a rejected promise, and closes the profile
// itself to read what the close says.
test('closing a profile reports the error and the rejection a page left unhandled', async () => {
  const profile = await launchProfile()
  const page = await profile.context.newPage()
  const raised: Error[] = []

  page.on('pageerror', (error) => raised.push(error))
  await page.goto(`chrome-extension://${profile.extensionId}/popup.html`)
  await page.evaluate(() => {
    setTimeout(() => {
      throw new Error('thrown in a timer')
    })
    Promise.reject(new Error('rejected and left'))
  })
  await expect.poll(() => raised.length).toBe(2)
  // What the page reported before this answer has arrived by the time the answer has.
  await page.evaluate(() => undefined)

  const failure: unknown = await profile.close().then(
    () => null,
    (error: unknown) => error,
  )

  expect(String(failure)).toContain('/popup.html: Uncaught Error: thrown in a timer')
  expect(String(failure)).toContain('/popup.html: Uncaught (in promise) Error: rejected and left')
})
