import { ChoiceRow, groupClass } from '@saffron/ui'
import type { Settings } from '../../../shared/wallet-types'
import { SettingsRow, SettingsSection } from './settings-section'

type CollectionSettingsProps = {
  settings: Settings
  onChange: (enabled: boolean) => void
}

// Whether Saffron asks its collections server about the wallet's inscriptions, with what that
// server is sent.
export function CollectionSettings({ settings, onChange }: CollectionSettingsProps) {
  return (
    <SettingsSection title="Collections">
      <div class={`flex flex-col px-3 pb-3 ${groupClass}`}>
        <SettingsRow title="Group inscriptions">
          <ChoiceRow
            label="Group inscriptions by collection"
            size="small"
            choices={[
              { value: 'on', label: 'On' },
              { value: 'off', label: 'Off' },
            ]}
            selected={settings.collections ? 'on' : 'off'}
            onSelect={(choice: 'on' | 'off') => onChange(choice === 'on')}
          />
        </SettingsRow>
        <p class="text-xs leading-relaxed text-content-muted">
          Saffron groups your inscriptions by collection and estimates their value at floor prices.
          For that it sends Saffron's collections server the IDs of your inscriptions and of their
          parents. Off, it sends nothing.
        </p>
      </div>
    </SettingsSection>
  )
}
