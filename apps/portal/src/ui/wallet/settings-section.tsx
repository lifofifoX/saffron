import { groupClass, scriptTypeNames } from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { QuorumTag } from '../components/keywords'
import { hasWalletDevices } from '../components/wallet-export'
import { BackupSection, DevicesSection } from './backup-section'
import { KeysSection } from './keys-section'
import { PolicySection } from './policy-section'
import type { WalletScope } from './wallet-scope'

// The Vault view: who holds its keys, its compiled script and spend paths, local signers, and
// backup options.
export function SettingsSection({ scope }: { scope: WalletScope }) {
  return (
    <div class="flex flex-col gap-5" data-testid="wallet-settings">
      <Part title="Keys">
        <KeysSection scope={scope} />
      </Part>
      <Part title="Policy" badge={<QuorumTag>{scriptTypeNames[scope.setup.context]}</QuorumTag>}>
        <PolicySection scope={scope} />
      </Part>
      {hasWalletDevices() && (
        <Part title="Wallets & devices">
          <DevicesSection scope={scope} />
        </Part>
      )}
      <Part title="Backup">
        <BackupSection scope={scope} />
      </Part>
    </div>
  )
}

function Part({
  title,
  badge,
  children,
}: {
  title: string
  badge?: ComponentChildren
  children: ComponentChildren
}) {
  return (
    <section class={`overflow-hidden ${groupClass}`}>
      <div class="flex items-center justify-between gap-3 border-b border-line bg-sub-band px-5 py-2.5">
        <h3 class="text-[12px] font-semibold tracking-wider text-content-muted uppercase">
          {title}
        </h3>
        {badge}
      </div>
      <div class="p-5">{children}</div>
    </section>
  )
}
