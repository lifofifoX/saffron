type InputReportListener = (event: { data: DataView }) => void

// Speculos's REST API takes one APDU and answers with the response and its status word.
export async function speculosExchange(speculosUrl: string, apdu: string): Promise<string> {
  const response = await fetch(`${speculosUrl}/apdu`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: apdu }),
  })

  if (!response.ok) throw new Error(`Speculos answered ${response.status}`)

  return ((await response.json()) as { data: string }).data
}

// Chrome's WebHID, with a Ledger whose APDUs the test hands to Speculos. The page frames them the
// way Ledger's HID transport does: 64-byte reports, each starting with the channel, tag 0x05 and a
// sequence number, the first also with the length. A device the picker allowed stays allowed for
// the extension, as in Chrome.
export function installFakeLedgerHid(): void {
  const reportSize = 64
  const allowedKey = 'fake-ledger-allowed'
  const listeners = new Set<InputReportListener>()
  let channel = [0, 0]
  let expectedLength = 0
  let received: number[] = []

  const toHex = (bytes: number[]) =>
    bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')
  const fromHex = (text: string) =>
    Array.from({ length: text.length / 2 }, (_, index) =>
      Number.parseInt(text.slice(index * 2, index * 2 + 2), 16),
    )

  async function answer(apdu: number[]) {
    const { speculosExchange } = window as unknown as {
      speculosExchange: (apdu: string) => Promise<string>
    }
    const response = fromHex(await speculosExchange(toHex(apdu)))
    let offset = 0

    for (let sequence = 0; sequence === 0 || offset < response.length; sequence += 1) {
      const header = [channel[0] ?? 0, channel[1] ?? 0, 0x05, sequence >> 8, sequence & 0xff]

      if (sequence === 0) header.push(response.length >> 8, response.length & 0xff)

      const chunk = response.slice(offset, offset + reportSize - header.length)
      const report = new Uint8Array(reportSize)

      report.set([...header, ...chunk])
      offset += chunk.length

      for (const listener of listeners) listener({ data: new DataView(report.buffer) })
    }
  }

  const device = {
    vendorId: 0x2c97,
    productId: 0x5011,
    productName: 'Nano S Plus',
    opened: false,
    collections: [],
    async open() {
      device.opened = true
    },
    async close() {
      device.opened = false
    },
    addEventListener(type: string, listener: InputReportListener) {
      if (type === 'inputreport') listeners.add(listener)
    },
    removeEventListener(_type: string, listener: InputReportListener) {
      listeners.delete(listener)
    },
    async sendReport(_reportId: number, data: Uint8Array) {
      const bytes = [...data]
      const sequence = ((bytes[3] ?? 0) << 8) | (bytes[4] ?? 0)

      if (sequence === 0) {
        channel = bytes.slice(0, 2)
        expectedLength = ((bytes[5] ?? 0) << 8) | (bytes[6] ?? 0)
        received = bytes.slice(7)
      } else {
        received.push(...bytes.slice(5))
      }

      if (received.length < expectedLength) return

      void answer(received.slice(0, expectedLength))
      received = []
    },
  }

  const hid = {
    async requestDevice() {
      localStorage.setItem(allowedKey, 'yes')

      return [device]
    },
    async getDevices() {
      return localStorage.getItem(allowedKey) ? [device] : []
    },
    addEventListener() {},
    removeEventListener() {},
  }

  Object.defineProperty(Navigator.prototype, 'hid', { configurable: true, get: () => hid })
}
