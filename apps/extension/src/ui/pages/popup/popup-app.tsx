import { useSignal } from '@preact/signals'
import { Notice } from '@saffron/ui'
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks'
import { lazyScreen, loadingScreens, loadWhenIdle } from '../../components/lazy-screen'
import { ScreenPlaceContext } from '../../hooks/screen-place'
import { markOnce } from '../../performance-marks'
import { watchFocus } from '../../session/focus'
import { lockFailure, watchLock, watchLockShortcut } from '../../session/lock'
import { watchUserActivity } from '../../session/user-activity'
import {
  activeSyncTarget,
  appState,
  errorMessage,
  refreshAppState,
  watchSnapshots,
} from '../../stores/app'
import { watchDrafts } from '../../stores/draft-lifetime'
import { cancelAskedPopupMemory } from '../../stores/early-state'
import { currentScreen, homePlace, onboardingScreens, type Screen } from '../../stores/navigation'
import { restorePopupMemory, watchPopupMemory } from '../../stores/popup-memory'
import { watchShownAddress } from '../../stores/receive-addresses'
import { cancelSend } from '../../stores/send-cancel'
import { markFailure } from '../../stores/stalled-inscriptions'
import { watchWalletDraft } from '../../stores/wallet-draft'
import { HomeScreen } from './home/home-screen'
import { WelcomeScreen } from './onboarding/welcome-screen'
import { UnlockScreen } from './unlock-screen'

// Non-initial screens load on demand so opening the popup parses only Home, Unlock and Welcome.
const AddMiniscriptScreen = lazyScreen(() =>
  import('./add-miniscript-screen').then((module) => module.AddMiniscriptScreen),
)
const CollectionScreen = lazyScreen(() =>
  import('./collection-screen').then((module) => module.CollectionScreen),
)
const InscriptionScreen = lazyScreen(() =>
  import('./inscription-screen').then((module) => module.InscriptionScreen),
)
const ConfirmMnemonicScreen = lazyScreen(() =>
  import('./onboarding/confirm-mnemonic-screen').then((module) => module.ConfirmMnemonicScreen),
)
const ConnectLedgerScreen = lazyScreen(() =>
  import('./onboarding/connect-ledger-screen').then((module) => module.ConnectLedgerScreen),
)
const ImportWalletScreen = lazyScreen(() =>
  import('./onboarding/import-wallet-screen').then((module) => module.ImportWalletScreen),
)
const SetPasswordScreen = lazyScreen(() =>
  import('./onboarding/set-password-screen').then((module) => module.SetPasswordScreen),
)
const ShowMnemonicScreen = lazyScreen(() =>
  import('./onboarding/show-mnemonic-screen').then((module) => module.ShowMnemonicScreen),
)
const ReceiveScreen = lazyScreen(() =>
  import('./receive-screen').then((module) => module.ReceiveScreen),
)

// A send's steps load together. A send is prepared only on a page that has loaded its Review, and
// confirmed only on one that has loaded the step that says it went out, so no send waits behind a
// page that failed to load, and none goes out before one. A popup that opens again on a Review it
// can't load cancels that send as Back leaves.
const SentScreen = lazyScreen(() =>
  import('./send/sent-screen').then((module) => module.SentScreen),
)
const ReviewScreen = lazyScreen(
  () => import('./send/review-screen').then((module) => module.ReviewScreen),
  { alongside: [SentScreen], leave: cancelSend },
)
const sendStep = { alongside: [ReviewScreen] }
const BumpScreen = lazyScreen(
  () => import('./send/bump-screen').then((module) => module.BumpScreen),
  sendStep,
)
const ConsolidateScreen = lazyScreen(
  () => import('./send/consolidate-screen').then((module) => module.ConsolidateScreen),
  sendStep,
)
const RefreshScreen = lazyScreen(
  () => import('./send/refresh-screen').then((module) => module.RefreshScreen),
  sendStep,
)
const SendInscriptionScreen = lazyScreen(
  () => import('./send/send-inscription-screen').then((module) => module.SendInscriptionScreen),
  sendStep,
)
const SendScreen = lazyScreen(
  () => import('./send/send-screen').then((module) => module.SendScreen),
  sendStep,
)

const SettingsScreen = lazyScreen(() =>
  import('./settings-screen').then((module) => module.SettingsScreen),
)
const AddressBookScreen = lazyScreen(() =>
  import('./address-book/address-book-screen').then((module) => module.AddressBookScreen),
)
const RecoveryPhraseScreen = lazyScreen(() =>
  import('./wallets/recovery-phrase-screen').then((module) => module.RecoveryPhraseScreen),
)
const WalletDetailsScreen = lazyScreen(() =>
  import('./wallets/wallet-details-screen').then((module) => module.WalletDetailsScreen),
)
const WalletsScreen = lazyScreen(() =>
  import('./wallets/wallets-screen').then((module) => module.WalletsScreen),
)

// The screens one click from Home, whose code loads once the page is idle.
const screensFromHome = [
  ReceiveScreen,
  SendScreen,
  InscriptionScreen,
  CollectionScreen,
  WalletsScreen,
  WalletDetailsScreen,
  SettingsScreen,
  ConsolidateScreen,
  RefreshScreen,
]

// A page that opens on a screen of its own, such as the Ledger tab, keeps no popup memory: the popup
// keeps its own.
export function PopupApp({ remembers = true }: { remembers?: boolean }) {
  const loadError = useSignal<string | null>(null)
  const restored = useSignal(false)

  // As the page mounts, not after its first paint, which an effect waits for: the answer asked for
  // as the page opened is usually there by now, so the first paint draws the screen.
  useLayoutEffect(() => {
    watchSnapshots()
    watchShownAddress()
    watchLock()
    watchLockShortcut()
    watchUserActivity()
    watchWalletDraft()
    refreshAppState()
      .then(async () => {
        if (remembers) await restorePopupMemory()

        watchDrafts()
        watchFocus()

        if (remembers) watchPopupMemory()
      })
      .then(() => {
        restored.value = true
      })
      .catch((error) => {
        if (remembers) cancelAskedPopupMemory()
        loadError.value = errorMessage(error)
      })
  }, [])

  const state = restored.value ? appState.value : null
  const screen = currentScreen.value
  const loading = loadingScreens.value

  // The first render is the first to draw a screen, and a screen still loading its code has drawn
  // nothing: a popup that opens again on a draft marks it once that screen shows. A screen counts
  // as loading only once it is on the page, so the count is read as the effect runs.
  useEffect(() => {
    if (state && loadingScreens.peek() === 0) markOnce('saffron:first-render')
  }, [Boolean(state), loading])

  useEffect(() => (state ? loadWhenIdle(screensFromHome) : undefined), [Boolean(state)])

  useEffect(() => {
    lockFailure.value = null
    markFailure.value = null
  }, [screen])

  if (loadError.value) {
    return (
      <div class="p-5">
        <Notice>{loadError.value}</Notice>
      </div>
    )
  }

  if (!state) return null
  if (state.vault.exists && !state.vault.unlocked) return <UnlockScreen />
  if (state.wallets.length === 0 && !onboardingScreens.has(screen.name)) return <WelcomeScreen />

  return (
    <div class="flex h-full flex-col">
      {lockFailure.value && <FailureNotice message={lockFailure.value} />}
      {markFailure.value && <FailureNotice message={markFailure.value} />}
      <div class="min-h-0 flex-1">
        <ScreenView screen={screen} />
        <KeptHome />
      </div>
    </div>
  )
}

function FailureNotice({ message }: { message: string }) {
  return (
    <div class="shrink-0 px-4 pt-4">
      <Notice>{message}</Notice>
    </div>
  )
}

// Home stays on the page, hidden, behind the screens opened from it, so Back shows it as it was
// left: scrolled to the same place, with the same lists shown whole and the inscriptions it had
// drawn. It is put there the first time it is in front, so a popup that opens again on a send
// draws no Home behind it, and stays while it is on the stack and the wallet is the same. A lock
// takes the whole page, and Home with it.
function KeptHome() {
  const place = homePlace.value
  const target = activeSyncTarget.value ?? ''
  const opened = useRef<string | null>(null)

  if (place === 'front') opened.current = target
  else if (place === null || opened.current !== target) opened.current = null

  if (place === null || opened.current === null) return null

  return (
    <div key={target} hidden={place !== 'front'} class="h-full">
      <ScreenPlaceContext.Provider value={place}>
        <HomeScreen />
      </ScreenPlaceContext.Provider>
    </div>
  )
}

function ScreenView({ screen }: { screen: Screen }) {
  switch (screen.name) {
    case 'home':
      return null
    case 'receive':
      return <ReceiveScreen />
    case 'send':
      return <SendScreen />
    case 'refresh':
      return <RefreshScreen pathIndex={screen.pathIndex} />
    case 'send-inscription':
      return (
        <SendInscriptionScreen
          inscriptionId={screen.inscriptionId}
          preset={screen.preset ?? null}
        />
      )
    case 'review':
      return <ReviewScreen preview={screen.preview} />
    case 'bump':
      return <BumpScreen kind={screen.kind} txid={screen.txid} />
    case 'consolidate':
      return <ConsolidateScreen />
    case 'sent':
      return <SentScreen txid={screen.txid} title={screen.title} />
    case 'inscription':
      return <InscriptionScreen inscriptionId={screen.inscriptionId} />
    case 'collection':
      return <CollectionScreen slug={screen.slug} />
    case 'wallets':
      return <WalletsScreen />
    case 'address-book':
      return <AddressBookScreen />
    case 'add-miniscript':
      return (
        <AddMiniscriptScreen
          parentWalletId={screen.parentWalletId}
          allowSeedSwitch={Boolean(screen.allowSeedSwitch)}
        />
      )
    case 'recovery-phrase':
      return <RecoveryPhraseScreen walletId={screen.walletId} />
    case 'wallet-details':
      return <WalletDetailsScreen walletId={screen.walletId} />
    case 'settings':
      return <SettingsScreen />
    case 'welcome':
      return <WelcomeScreen />
    case 'show-mnemonic':
      return <ShowMnemonicScreen />
    case 'confirm-mnemonic':
      return <ConfirmMnemonicScreen />
    case 'import-wallet':
      return <ImportWalletScreen source={screen.source} />
    case 'connect-ledger':
      return <ConnectLedgerScreen />
    case 'set-password':
      return <SetPasswordScreen />
  }
}
