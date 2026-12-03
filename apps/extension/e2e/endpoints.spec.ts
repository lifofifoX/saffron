import { createServer, request, type Server } from 'node:http'
import { defaultEndpoints } from '@saffron/chain'
import { expect, test } from './fixtures'
import { backUpNewMnemonic, openSettings, popupSize, setPassword } from './flows'
import { proxiedEsploraUrl } from './local-services'

let proxy: Server

test.beforeAll(async () => {
  const target = new URL(defaultEndpoints.regtest.esploraUrl)

  proxy = createServer((incoming, outgoing) => {
    const forwarded = request(
      {
        host: target.hostname,
        port: target.port,
        path: incoming.url,
        method: incoming.method,
        headers: incoming.headers,
      },
      (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers)
        response.pipe(outgoing)
      },
    )

    incoming.pipe(forwarded)
  })
  await new Promise<void>((resolve) => {
    const { hostname, port } = new URL(proxiedEsploraUrl)

    proxy.listen(Number(port), hostname, resolve)
  })
})

test.afterAll(async () => {
  await new Promise((resolve) => proxy.close(resolve))
})

test('saves custom servers, then goes back to the built-in ones', async ({ page, extensionId }) => {
  await page.setViewportSize(popupSize)
  await page.goto(`chrome-extension://${extensionId}/popup.html`)
  await backUpNewMnemonic(page)
  await setPassword(page)
  await openSettings(page)

  const esplora = page.getByLabel('Esplora URL')
  const builtIn = page.getByRole('button', { name: 'Use built-in servers' })

  await esplora.fill(proxiedEsploraUrl)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(builtIn).toBeVisible()
  await expect(page.getByRole('alert')).toHaveCount(0)

  await builtIn.click()
  await expect(builtIn).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(esplora).toHaveValue(defaultEndpoints.regtest.esploraUrl)
})
