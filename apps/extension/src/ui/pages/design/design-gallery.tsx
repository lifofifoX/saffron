import {
  AmountDisplay,
  Badge,
  Button,
  Checkbox,
  ChoiceRow,
  CopyButton,
  Notice,
  PencilIcon,
  SaffronMark,
  Select,
  Tabs,
  TextArea,
  TextInput,
  TrashIcon,
} from '@saffron/ui'
import type { ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { ConfirmSheet } from '../../components/confirm-sheet'
import { InlineField } from '../../components/inline-field'
import { Menu } from '../../components/menu'

const swatches = [
  { name: 'Canvas', className: 'bg-canvas' },
  { name: 'Surface', className: 'bg-surface' },
  { name: 'Raised', className: 'bg-surface-raised' },
  { name: 'Text', className: 'bg-content' },
  { name: 'Action', className: 'bg-accent' },
  { name: 'Bitcoin', className: 'bg-bitcoin' },
]

// Names as long as a wallet's may be, the second with no space to break at.
const longName = 'Family savings, kept with the lawyer and at the bank on Main St.'
const unbrokenName = 'Family-savings-kept-with-the-lawyer-and-in-the-safe-upstairs-too'

export function DesignGallery() {
  const [sheetOpen, setSheetOpen] = useState(false)
  const [speed, setSpeed] = useState('normal')
  const [phrase, setPhrase] = useState(longName)
  const [theme, setTheme] = useState('dark')
  const [minutes, setMinutes] = useState(15)
  const [tab, setTab] = useState('coins')
  const [template, setTemplate] = useState('multisig')
  const [checked, setChecked] = useState(true)

  return (
    <main class="mx-auto flex max-w-2xl flex-col gap-8 p-8">
      <header class="flex items-center gap-3">
        <SaffronMark size={32} />
        <h1 class="text-2xl font-bold tracking-tight">Saffron design system</h1>
      </header>

      <Section title="Palette">
        <div class="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {swatches.map(({ name, className }) => (
            <div key={name} class="flex flex-col gap-1">
              <div class={`h-10 rounded-control border border-edge ${className}`} />
              <span class="text-xs text-content-muted">{name}</span>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Buttons">
        <div class="flex flex-wrap gap-2">
          <Button>Send</Button>
          <Button variant="secondary">Receive</Button>
          <Button variant="ghost">Cancel</Button>
          <Button variant="danger">Remove wallet</Button>
          <Button loading>Signing</Button>
          <Button disabled>Disabled</Button>
          <Button size="small" variant="secondary">
            Small
          </Button>
          <CopyButton value="bc1q" label="Copy address" variant="secondary" size="small" />
        </div>
      </Section>

      <Section title="Choices">
        <ChoiceRow
          choices={[
            { value: 'slow', label: 'Slow' },
            { value: 'normal', label: 'Normal' },
            { value: 'fast', label: 'Fast' },
          ]}
          selected={speed}
          onSelect={setSpeed}
        />
        <ChoiceRow
          label="Recovery phrase"
          choices={[longName, unbrokenName].map((name) => ({ value: name, label: name }))}
          selected={phrase}
          onSelect={setPhrase}
        />
        <div class="flex items-center justify-between gap-3">
          <span class="text-[13px] font-medium">Appearance</span>
          <ChoiceRow
            size="small"
            choices={[
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' },
            ]}
            selected={theme}
            onSelect={setTheme}
          />
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-[13px] font-medium">Auto-lock</span>
          <Select
            label="Auto-lock after"
            options={[5, 15, 60].map((value) => ({ value, label: `${value} min` }))}
            selected={minutes}
            onSelect={setMinutes}
          />
        </div>
      </Section>

      <Section title="Tabs">
        <Tabs
          label="Wallet contents"
          selected={tab}
          onSelect={setTab}
          tabs={[
            { value: 'inscriptions', label: 'Inscriptions' },
            { value: 'coins', label: 'Coins' },
          ]}
          panelClass="pt-3 text-sm text-content-muted"
        >
          {tab === 'coins' ? 'Coins' : 'Inscriptions'}
        </Tabs>
      </Section>

      <Section title="Inputs">
        <TextInput label="Wallet name" placeholder="Everyday" hint="Only you see this name." />
        <TextInput
          label="Recipient"
          monospace
          value="bc1qnotanaddress"
          error="This is not a valid Bitcoin address."
        />
        <InlineField
          label="Wallet name"
          value="Savings"
          maxLength={64}
          textClass="text-sm font-medium"
          onSave={async () => {}}
          onCancel={() => {}}
        />
        <TextArea
          label="Policy"
          value="thresh(2,pk(Alice),pk(Bob),pk(Carol))"
          rows={2}
          aside={
            <Select
              label="Template"
              options={[
                { value: 'multisig', label: '2 of 3' },
                { value: 'recovery', label: 'Recovery' },
                { value: 'inheritance', label: 'Inheritance', disabled: true },
              ]}
              selected={template}
              onSelect={setTemplate}
            />
          }
          onValueChange={() => {}}
        />
        <Select
          label="Inscription"
          size="medium"
          options={[
            { value: 'first', label: 'Inscription 1a2b3c…i0' },
            { value: 'second', label: '3 inscriptions' },
          ]}
          selected="first"
          onSelect={() => {}}
        />
        <label class="flex items-center gap-2 text-sm">
          <Checkbox checked={checked} onCheckedChange={setChecked} />I checked this address
        </label>
      </Section>

      <Section title="Menu">
        <div class="flex justify-end">
          <Menu
            label="Options for Everyday"
            items={[
              { label: 'Rename', icon: <PencilIcon size={14} />, onSelect: () => {} },
              {
                label: 'Remove wallet',
                icon: <TrashIcon size={14} />,
                danger: true,
                onSelect: () => {},
                unavailable: 'Remove its miniscript wallets first',
              },
            ]}
          />
        </div>
      </Section>

      <Section title="Notices">
        <Notice>Couldn't reach Esplora.</Notice>
        <Notice tone="warning">This coin carries an inscription.</Notice>
        <Notice tone="info">Needs cosigners.</Notice>
      </Section>

      <Section title="Amounts">
        <AmountDisplay sats={123_456_789n} />
      </Section>

      <Section title="Badges">
        <div class="flex flex-wrap gap-2">
          <Badge>Neutral</Badge>
          <Badge tone="warning">Pending</Badge>
          <Badge tone="success">Connected</Badge>
          <Badge tone="warning">Problems</Badge>
          <Badge tone="danger">Unavailable</Badge>
        </div>
      </Section>

      <Section title="Confirm sheet">
        <div>
          <Button variant="ghost" size="small" onClick={() => setSheetOpen(true)}>
            <span class="text-danger">Remove wallet</span>
          </Button>
        </div>
        <ConfirmSheet
          open={sheetOpen}
          title="Remove Savings?"
          confirmLabel="Remove"
          onConfirm={() => setSheetOpen(false)}
          onClose={() => setSheetOpen(false)}
        >
          Only its recovery phrase can add it back.
        </ConfirmSheet>
      </Section>
    </main>
  )
}

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section class="flex flex-col gap-3">
      <h2 class="text-xs font-medium text-content-muted">{title}</h2>
      {children}
    </section>
  )
}
