import { formatSats } from './format'
import { icon } from './icons'
import { address } from './sample/made-up'

type HubMode = 'spend' | 'setup'

const neededSignatures = 2
const proposalFeeSats = 710
const copyReplyDurationMs = 1600

function compactAddress(value: string): string {
  return `${value.slice(0, 4)} ${value.slice(4, 8)}…${value.slice(-4)}`
}

const recipientAddress = compactAddress(address('bc1q', 701))
const protectedAddress = compactAddress(address('bc1p', 702))
const paymentAddress = compactAddress(address('bc1q', 703))

// Interactive illustration of Saffron Portal: cosigners keep keys in their own wallets and pass
// sealed setup and signing events into one shared workspace.
export function mountPortal(place: HTMLElement) {
  let mode: HubMode = 'spend'
  let bobSigned = false
  let carolSigned = false
  let broadcasted = false
  let carolKeyAdded = false
  let linkCopied = false
  let copyTimer: ReturnType<typeof setTimeout> | undefined

  const draw = () => {
    const isSpend = mode === 'spend'
    const signedCount = 1 + (bobSigned ? 1 : 0) + (carolSigned ? 1 : 0)
    const quorumReady = signedCount >= neededSignatures
    const progress = Math.min(100, Math.round((signedCount / neededSignatures) * 100))

    const aliceLive = true
    const bobLive = isSpend ? bobSigned : true
    const carolLive = isSpend ? carolSigned : carolKeyAdded

    const aliceControl = isSpend
      ? '<span class="tag ready">Signed</span>'
      : '<span class="tag ready">Key in</span>'

    const bobControl = isSpend
      ? bobSigned
        ? '<span class="tag ready">Signed</span>'
        : broadcasted
          ? '<span class="portal-unused">Not needed</span>'
          : '<button type="button" class="portal-action primary" data-action="sign-bob">Sign</button>'
      : '<span class="tag ready">Key in</span>'

    const carolControl = isSpend
      ? carolSigned
        ? '<span class="tag ready">Signed</span>'
        : broadcasted
          ? '<span class="portal-unused">Not needed</span>'
          : '<button type="button" class="portal-action" data-action="sign-carol">Add PSBT</button>'
      : carolKeyAdded
        ? '<span class="tag ready">Key in</span>'
        : '<button type="button" class="portal-action primary" data-action="add-carol">Add xpub</button>'

    const roomBody = isSpend
      ? renderSpendRoom(signedCount, quorumReady, progress, broadcasted)
      : renderSetupRoom(carolKeyAdded, linkCopied)

    place.innerHTML = `
      <div class="portal-stage">
        <div class="portal-signers-column">
          <div class="portal-column-label">
            <span>Cosigners</span>
            <span>Keys stay local</span>
          </div>
          <div class="portal-signer-stack">
            <div class="portal-signer-card ${aliceLive ? 'is-live' : ''}">
              <div class="portal-signer-identity">
                <span class="portal-wallet-icon">${icon('hardware', 15)}</span>
                <span class="portal-signer-meta">
                  <span class="portal-signer-name">Alice</span>
                  <span class="portal-signer-kind">Ledger</span>
                </span>
              </div>
              ${aliceControl}
            </div>

            <div class="portal-signer-card ${bobLive ? 'is-live' : ''}">
              <div class="portal-signer-identity">
                <span class="portal-wallet-icon">
                  <img src="assets/saffron.png" alt="" width="17" height="17">
                </span>
                <span class="portal-signer-meta">
                  <span class="portal-signer-name">Bob <em class="portal-you">you</em></span>
                  <span class="portal-signer-kind">Saffron</span>
                </span>
              </div>
              ${bobControl}
            </div>

            <div class="portal-signer-card ${carolLive ? 'is-live' : ''}">
              <div class="portal-signer-identity">
                <span class="portal-wallet-icon">${icon('file', 15)}</span>
                <span class="portal-signer-meta">
                  <span class="portal-signer-name">Carol</span>
                  <span class="portal-signer-kind">Any PSBT wallet</span>
                </span>
              </div>
              ${carolControl}
            </div>
          </div>
        </div>

        <div class="portal-bus" aria-hidden="true">
          <svg class="portal-bus-svg" viewBox="0 0 144 210" preserveAspectRatio="none">
            <path class="portal-bus-path ${aliceLive ? 'is-live' : ''}" d="M 0 34 H 20 V 105 H 144" vector-effect="non-scaling-stroke"/>
            <path class="portal-bus-path ${bobLive ? 'is-live' : ''}" d="M 0 105 H 144" vector-effect="non-scaling-stroke"/>
            <path class="portal-bus-path ${carolLive ? 'is-live' : ''}" d="M 0 176 H 20 V 105 H 144" vector-effect="non-scaling-stroke"/>
          </svg>
          <span class="portal-bus-pill">${icon('lock', 11)} Sealed events</span>
        </div>

        <div class="portal-room-column">
          <div class="portal-column-label">
            <span>Shared workspace</span>
            <span>Holds no keys</span>
          </div>
          <div class="portal-room">
            <div class="portal-room-head">
              <span class="portal-room-brand">${icon('globe', 14)}portal.saffron.money</span>
              <div class="portal-mode-switch" role="group" aria-label="Portal view">
                <button type="button" data-mode="spend" aria-pressed="${String(isSpend)}">Spend</button>
                <button type="button" data-mode="setup" aria-pressed="${String(!isSpend)}">Setup</button>
              </div>
            </div>
            <div class="portal-room-body" aria-live="polite">
              ${roomBody}
            </div>
          </div>
        </div>
      </div>`
  }

  place.addEventListener('click', (event) => {
    const button =
      event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null

    if (!button) return

    const nextMode = button.dataset.mode

    if (nextMode === 'spend' || nextMode === 'setup') {
      mode = nextMode
      draw()
      return
    }

    const { action } = button.dataset

    if (action === 'sign-bob') {
      bobSigned = true
      draw()
      return
    }

    if (action === 'sign-carol') {
      carolSigned = true
      draw()
      return
    }

    if (action === 'broadcast') {
      broadcasted = true
      draw()
      return
    }

    if (action === 'reset-spend') {
      bobSigned = false
      carolSigned = false
      broadcasted = false
      draw()
      return
    }

    if (action === 'add-carol') {
      carolKeyAdded = true
      draw()
      return
    }

    if (action === 'reset-setup') {
      carolKeyAdded = false
      draw()
      return
    }

    if (action === 'copy-link') {
      linkCopied = true
      draw()
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => {
        linkCopied = false
        draw()
      }, copyReplyDurationMs)
    }
  })

  draw()
}

function renderSpendRoom(
  signedCount: number,
  quorumReady: boolean,
  progress: number,
  broadcasted: boolean,
): string {
  const statusTag = broadcasted
    ? '<span class="tag ready">Broadcasted</span>'
    : quorumReady
      ? '<span class="tag ready">Ready to broadcast</span>'
      : `<span class="tag waits">${signedCount} of ${neededSignatures} signed</span>`

  const footer = broadcasted
    ? '<span class="portal-room-note">Pending confirmation</span><button type="button" class="portal-reset" data-action="reset-spend">Reset</button>'
    : quorumReady
      ? '<button type="button" class="portal-reset" data-action="reset-spend">Reset</button><button type="button" class="portal-action success" data-action="broadcast">Broadcast</button>'
      : '<span class="portal-room-note">Waiting on 1 cosigner</span><span class="portal-room-note">Taproot 2-of-3</span>'

  return `
    <div class="portal-room-top">
      <div>
        <b>Send 0.3 BTC</b>
        <span class="portal-room-subtitle">Treasury · 2-of-3 Taproot</span>
      </div>
      ${statusTag}
    </div>
    <div class="portal-meter" aria-hidden="true">
      <span class="${quorumReady ? 'done' : ''}" style="width:${progress}%"></span>
    </div>
    <div class="portal-room-meta">
      <div>
        <span>Recipient</span>
        <strong class="portal-mono">${recipientAddress}</strong>
      </div>
      <div>
        <span>Network fee</span>
        <strong>${formatSats(proposalFeeSats)} · 5 sat/vB</strong>
      </div>
    </div>
    <div class="portal-room-foot">
      ${footer}
    </div>`
}

function renderSetupRoom(carolKeyAdded: boolean, linkCopied: boolean): string {
  const keysCount = carolKeyAdded ? 3 : 2
  const statusTag = carolKeyAdded
    ? '<span class="tag ready">3 of 3 keys</span>'
    : `<span class="tag waits">${keysCount} of 3 keys</span>`

  const copyLabel = linkCopied ? `${icon('check', 12)} Copied` : 'Copy'

  const footer = carolKeyAdded
    ? '<span class="portal-room-note">Ready to verify and export backup or BSMS.</span><button type="button" class="portal-reset" data-action="reset-setup">Reset</button>'
    : `<span class="portal-room-note">Add Carol's key to derive shared addresses.</span>`

  return `
    <div class="portal-room-top">
      <div>
        <b>Treasury</b>
        <span class="portal-room-subtitle">Assemble 2-of-3 wallet</span>
      </div>
      ${statusTag}
    </div>
    <div class="portal-invite-box">
      <code>portal.saffron.money/<em>#k9x4…7m2q</em></code>
      <button type="button" class="portal-action ${linkCopied ? 'replied' : ''}" data-action="copy-link">${copyLabel}</button>
    </div>
    <div class="portal-room-meta">
      <div>
        <span>Protected</span>
        <strong class="portal-mono">${protectedAddress}</strong>
      </div>
      <div>
        <span>Bitcoin</span>
        <strong class="portal-mono">${paymentAddress}</strong>
      </div>
    </div>
    <div class="portal-room-foot">
      ${footer}
    </div>`
}
