import { buttonClasses } from '@saffron/ui'

type FileButtonProps = {
  label: string
  accept: string
  class?: string // how it is drawn where it isn't a button: a row in a menu
  onFile: (file: File) => void
}

// A button that opens one file. Picking the same file again opens it again.
export function FileButton({
  label,
  accept,
  class: classes = buttonClasses('secondary', 'small'),
  onFile,
}: FileButtonProps) {
  function open(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]

    input.value = ''

    if (file) onFile(file)
  }

  return (
    <label class={`${classes} cursor-pointer`}>
      {label}
      <input type="file" accept={accept} class="sr-only" onChange={open} />
    </label>
  )
}
