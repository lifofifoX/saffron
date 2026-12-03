import type { WalletAnalysis } from '@saffron/miniscript'
import { Button, CopyButton } from '@saffron/ui'
import { useState } from 'preact/hooks'

// The descriptor and its checksum, which catches a mistyped descriptor and nothing more: anyone
// can build another wallet with the same one. Both stay in the page while folded, so a test can
// still read them without cluttering the policy view.
export function DescriptorTools({ analysis }: { analysis: WalletAnalysis }) {
  const [open, setOpen] = useState(false)

  return (
    <div class="flex flex-col gap-2">
      <div class="-ml-2.5 flex flex-wrap items-center gap-1">
        <Button variant="ghost" size="small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide descriptor' : 'Show descriptor'}
        </Button>
        <CopyButton
          value={analysis.descriptor}
          label="Copy descriptor"
          variant="ghost"
          size="small"
        />
      </div>
      <div
        hidden={!open}
        class="sunk flex flex-col gap-1.5 rounded-control border border-line px-3.5 py-2.5"
      >
        <div class="flex items-center justify-between gap-2 text-[11px] text-content-faint">
          <span>Output descriptor</span>
          <span class="font-mono">
            #<span data-testid="descriptor-checksum">{analysis.checksum}</span>
          </span>
        </div>
        <p
          class="font-mono text-[11px] leading-relaxed break-all text-content-muted"
          data-testid="descriptor"
        >
          {analysis.descriptor}
        </p>
      </div>
    </div>
  )
}
