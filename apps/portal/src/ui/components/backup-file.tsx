import { pickBackup } from '../shell/picked-backup'
import { FileButton } from './file-button'

type BackupFileProps = { class: string; onPick?: () => void }

// What picks a backup file to open, drawn as its place has it: a button, a menu's row.
export function BackupFile({ class: classes, onPick }: BackupFileProps) {
  return (
    <FileButton
      label="Open backup"
      accept=".txt"
      class={classes}
      onFile={(file) => {
        onPick?.()
        pickBackup(file)
      }}
    />
  )
}
