import { setTimeout as delay } from 'node:timers/promises'

type Button = 'left' | 'right' | 'both'

type Outcome<Result> = { value: Result } | { error: unknown }

// The screens where Ledger's own tests approve on a Nano: registering a wallet, showing an
// address, signing a transaction or a message, and going on past the warning about inputs the
// pass doesn't sign.
const approvals = [
  'Register account',
  'Confirm',
  'Sign transaction',
  'Sign message',
  'Continue anyway',
]

// Speculos's REST API: what the screen shows, and the buttons.
export class SpeculosDevice {
  readonly url: string

  constructor(url: string) {
    this.url = url
  }

  async screen(): Promise<string[]> {
    const response = await fetch(`${this.url}/events?currentscreenonly=true`)

    if (!response.ok) throw new Error(`Speculos answered ${response.status}`)

    const { events } = (await response.json()) as { events: { text: string }[] }

    return events.map((event) => event.text)
  }

  async press(button: Button): Promise<void> {
    const response = await fetch(`${this.url}/button/${button}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'press-and-release' }),
    })

    if (!response.ok) throw new Error(`Speculos answered ${response.status}`)
  }

  // Runs an exchange that waits on the device, scrolling through every review screen and approving
  // on the last, the way a person would.
  async approving<Result>(action: () => Promise<Result>): Promise<Result> {
    const finished: { outcome: Outcome<Result> | null } = { outcome: null }
    let approvedScreen: string | null = null
    const running = action().then(
      (value) => {
        finished.outcome = { value }
      },
      (error: unknown) => {
        finished.outcome = { error }
      },
    )

    while (!finished.outcome) {
      const texts = await this.screen()
      const screen = texts.join('\n')
      const isApproval = texts.some((text) => approvals.some((word) => text.startsWith(word)))

      if (isApproval && screen !== approvedScreen) {
        approvedScreen = screen
        await this.press('both')
      } else {
        await this.press('right')
      }

      await delay(200)
    }

    await running

    const { outcome } = finished

    if ('error' in outcome) throw outcome.error

    return outcome.value
  }
}
