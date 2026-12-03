import { ChoiceRow, groupClass } from '@saffron/ui'
import type { InscriptionAddresses, Settings } from '../../../shared/wallet-types'
import { SettingsRow, SettingsSection } from './settings-section'

type InscriptionSettingsProps = {
  settings: Settings
  onChange: (addresses: InscriptionAddresses) => void
}

// Which of a wallet's protected addresses Home's Inscriptions tab and Coins tab list.
export function InscriptionSettings({ settings, onChange }: InscriptionSettingsProps) {
  return (
    <SettingsSection title="Inscriptions">
      <div class={`flex flex-col px-3 pb-3 ${groupClass}`}>
        <SettingsRow title="Show from">
          <ChoiceRow
            label="Show inscriptions from"
            size="small"
            choices={[
              { value: 'primary', label: 'Primary address' },
              { value: 'all', label: 'All addresses' },
            ]}
            selected={settings.inscriptionAddresses}
            onSelect={onChange}
          />
        </SettingsRow>
        <p class="text-xs leading-relaxed text-content-muted">
          Home lists the inscriptions and coins on a wallet's primary protected address. All
          addresses lists those on its other protected addresses too.
        </p>
      </div>
    </SettingsSection>
  )
}
