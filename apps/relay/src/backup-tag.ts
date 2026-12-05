import { DurableObject } from 'cloudflare:workers'
import { createEsploraClient, maximumBackupsPerTag } from '@saffron/chain'
import { backupInscriptionTxid } from '@saffron/core'
import type { Env } from './env'

const keptKey = 'kept'
const waitingKey = 'unconfirmed'
const uncheckedKey = 'inscriptions' // filed before the index told a reveal in a block from one waiting

type Filed = { kept: string[]; waiting: string[] }

// The backups filed under one lookup tag on one network. A lookup that finds none writes nothing.
// One whose reveal is in a block is kept for good. One filed before its first block, as the portal
// files right after it broadcasts, is kept while the tag has room. Once the tag is full the oldest
// of those gives way, unless the relay's Esplora then has it in a block, which keeps it for good
// too: a reveal still in the mempool costs next to nothing to replace by another, so otherwise 64
// of them would shut a key's real backup out, and a real one must not go for having been filed
// early.
export class BackupTag extends DurableObject<Env> {
  private filing: Promise<unknown> = Promise.resolve()
  private cachedFiled: Filed | null = null
  private hasLegacyUnchecked = true

  // false once the tag keeps as many in a block as it may. One filing at a time: a full tag reads
  // Esplora before it stores, and another filing let in meanwhile would start from the same list
  // and overwrite this one's.
  add(inscriptionId: string, confirmed: boolean, esploraUrl: string): Promise<boolean> {
    const added = this.filing.then(() => this.file(inscriptionId, confirmed, esploraUrl))

    this.filing = added.catch(() => undefined)

    return added
  }

  private async file(
    inscriptionId: string,
    confirmed: boolean,
    esploraUrl: string,
  ): Promise<boolean> {
    const filed = await this.filed()

    // One filed again before its block keeps its place, so filing junk again can't outlast it.
    if (filed.kept.includes(inscriptionId)) return true
    if (!confirmed && filed.waiting.includes(inscriptionId)) return true

    const others = filed.waiting.filter((id) => id !== inscriptionId)
    const { kept, waiting } = await withRoom({ kept: filed.kept, waiting: others }, esploraUrl)
    const full = kept.length >= maximumBackupsPerTag

    if (full) await this.store({ kept, waiting })
    else if (confirmed) await this.store({ kept: [...kept, inscriptionId], waiting })
    else await this.store({ kept, waiting: [...waiting, inscriptionId] })

    return !full
  }

  async list(): Promise<string[]> {
    const { kept, waiting } = await this.filed()

    return [...kept, ...waiting]
  }

  private async filed(): Promise<Filed> {
    if (this.cachedFiled) return this.cachedFiled

    const stored = await this.ctx.storage.get<string[]>([keptKey, waitingKey, uncheckedKey])
    const kept = stored.get(keptKey) ?? []
    const keptSet = new Set(kept)
    const waiting = [...(stored.get(uncheckedKey) ?? []), ...(stored.get(waitingKey) ?? [])]
    const next: Filed = { kept, waiting: [...new Set(waiting)].filter((id) => !keptSet.has(id)) }

    this.hasLegacyUnchecked = stored.has(uncheckedKey)
    this.cachedFiled = next

    return next
  }

  // Written together, with no wait between, so the two lists and the old one never disagree.
  private async store(next: Filed): Promise<void> {
    try {
      const written = this.ctx.storage.put({ [keptKey]: next.kept, [waitingKey]: next.waiting })

      if (this.hasLegacyUnchecked) {
        await Promise.all([written, this.ctx.storage.delete(uncheckedKey)])
        this.hasLegacyUnchecked = false
      } else {
        await written
      }

      this.cachedFiled = next
    } catch (error) {
      this.cachedFiled = null
      this.hasLegacyUnchecked = true
      throw error
    }
  }
}

// Room for one more: while the tag is full, its oldest waiting backup is kept for good when its
// reveal is in a block by now, and gives way otherwise. Each is read at most once, here.
async function withRoom({ kept, waiting }: Filed, esploraUrl: string): Promise<Filed> {
  const esplora = createEsploraClient(esploraUrl)
  const inBlock = async (inscriptionId: string) => {
    const reveal = await esplora.transaction(backupInscriptionTxid(inscriptionId) ?? '')

    return reveal !== null && reveal.blockHeight !== null
  }
  let filed = { kept, waiting }

  while (
    filed.kept.length < maximumBackupsPerTag &&
    filed.kept.length + filed.waiting.length >= maximumBackupsPerTag
  ) {
    const [oldest = '', ...rest] = filed.waiting

    filed = (await inBlock(oldest))
      ? { kept: [...filed.kept, oldest], waiting: rest }
      : { kept: filed.kept, waiting: rest }
  }

  // A tag that keeps as many in a block as it may has no room for one that waits.
  return filed.kept.length < maximumBackupsPerTag ? filed : { kept: filed.kept, waiting: [] }
}
