import { TextInput } from '@saffron/ui'
import { useState } from 'preact/hooks'
import { Screen } from '../../../components/screen'
import { ContactPickList } from './contact-pick-list'

export function RecipientPicker({
  kind,
  onPick,
  onBack,
}: {
  kind: 'bitcoin' | 'inscription'
  onPick: (address: string) => void
  onBack: () => void
}) {
  const [query, setQuery] = useState('')
  return (
    <Screen title="Choose contact" walletHeader="full" onBack={onBack}>
      <TextInput label="Filter contacts" value={query} onValueChange={setQuery} />
      <ContactPickList kind={kind} query={query} onPick={onPick} />
    </Screen>
  )
}
