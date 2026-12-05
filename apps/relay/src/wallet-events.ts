import { DurableObject } from 'cloudflare:workers'
import { isCount } from '@saffron/core'
import { base64urlnopad } from '@scure/base'
import type { Env } from './env'
import { sameDigest, sha256Hex } from './hashes'
import {
  authorSecretBytes,
  type ClientMessage,
  keepAlive,
  maximumEventsLength,
  minimumCountedLength,
  parseClientMessage,
  type ServerMessage,
  signInAgainMessage,
  walletAuthor,
  walletIdOfPath,
} from './protocol'

type Join = Extract<ClientMessage, { type: 'join' }>

type Attachment = { walletId: string; author: string | null } // null until the socket joins

// One per wallet. The first join claims the wallet with its write token, stored only as a
// hash; every later join must bring the same token, and every join a session of a signed-in
// account. Each socket must join before it can post, and each post keeps who posted it, by an
// author keyed with a secret the wallet keeps, which the socket is told when it joins.
// Reads and writes stay synchronous after the last await, so every socket sees messages in order.
// A wallet with a message is kept for good; one nobody posts in goes after EMPTY_WALLET_SECONDS.
export class WalletEvents extends DurableObject<Env> {
  private claimedTokenHash: string | null | undefined = undefined
  private cachedAuthorSecret: Uint8Array | null = null
  private cachedUsedBytes: number | null = null
  private cachedIsEmpty: boolean | null = null

  constructor(context: DurableObjectState, env: Env) {
    super(context, env)
    this.createTables()
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(keepAlive.request, keepAlive.response),
    )
  }

  override async fetch(request: Request): Promise<Response> {
    const walletId = walletIdOfPath(new URL(request.url).pathname)

    if (!walletId) return new Response('Not found', { status: 404 })

    const pair = new WebSocketPair()
    const attachment: Attachment = { walletId, author: null }

    this.ctx.acceptWebSocket(pair[1])
    pair[1].serializeAttachment(attachment)

    if (this.isEmpty() && (await this.ctx.storage.getAlarm()) === null) await this.expireEmpty()

    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const message = typeof data === 'string' ? parseClientMessage(data) : null

    if (!message) return refuse(socket, 'The relay could not read that message')
    if (message.type === 'join') return this.join(socket, message)

    const author = attachmentOf(socket).author

    if (author === null) return refuse(socket, 'Join before posting')

    return this.post(socket, author, message.body)
  }

  // Only an empty wallet goes: one with a message is kept, even if an alarm fires on it.
  override async alarm(): Promise<void> {
    if (!this.isEmpty()) return

    for (const socket of this.ctx.getWebSockets()) socket.close(1000, 'This link expired')

    await this.ctx.storage.deleteAll()
    this.claimedTokenHash = null
    this.cachedAuthorSecret = null
    this.cachedUsedBytes = 0
    this.cachedIsEmpty = true
    this.createTables()
  }

  private async join(socket: WebSocket, { token, after, account, session }: Join): Promise<void> {
    const [tokenHash, sessionHash] = await Promise.all([sha256Hex(token), sha256Hex(session)])

    if (!(await this.env.ACCOUNTS.getByName(account).hasSession(sessionHash))) {
      return refuse(socket, signInAgainMessage)
    }

    if (this.claimedTokenHash === undefined) {
      const row = this.ctx.storage.sql
        .exec<{ token_hash: string }>('SELECT token_hash FROM claim')
        .toArray()[0]

      this.claimedTokenHash = row?.token_hash ?? null
    }

    if (this.claimedTokenHash !== null && !sameDigest(this.claimedTokenHash, tokenHash)) {
      return refuse(socket, "This link doesn't match")
    }

    if (this.claimedTokenHash === null) {
      this.ctx.storage.sql.exec('INSERT INTO claim (id, token_hash) VALUES (1, ?)', tokenHash)
      this.claimedTokenHash = tokenHash
    }

    const { walletId } = attachmentOf(socket)
    const author = this.authorOf(account)
    const attachment: Attachment = { walletId, author }

    socket.serializeAttachment(attachment)

    const messages = this.ctx.storage.sql.exec<{ sequence: number; author: string; body: string }>(
      'SELECT sequence, author, body FROM messages WHERE sequence > ? ORDER BY sequence',
      after,
    )

    for (const { sequence, author: poster, body } of messages) {
      send(socket, { type: 'message', sequence, author: poster, body })
    }

    send(socket, { type: 'ready', author })
  }

  // The wallet takes its secret at its first join.
  private authorOf(account: string): string {
    if (!this.cachedAuthorSecret) {
      const stored = this.ctx.storage.sql
        .exec<{ secret: string }>('SELECT secret FROM author_secret')
        .toArray()[0]

      if (stored) {
        this.cachedAuthorSecret = base64urlnopad.decode(stored.secret)
      } else {
        const secret = crypto.getRandomValues(new Uint8Array(authorSecretBytes))

        this.ctx.storage.sql.exec(
          'INSERT INTO author_secret (id, secret) VALUES (1, ?)',
          base64urlnopad.encode(secret),
        )
        this.cachedAuthorSecret = secret
      }
    }

    return walletAuthor(this.cachedAuthorSecret, account)
  }

  private async post(socket: WebSocket, author: string, body: string): Promise<void> {
    if (this.cachedUsedBytes === null) {
      const { used } = this.ctx.storage.sql
        .exec<{ used: number }>(
          'SELECT COALESCE(SUM(MAX(LENGTH(body), ?)), 0) AS used FROM messages',
          minimumCountedLength,
        )
        .one()

      this.cachedUsedBytes = used
    }

    const counted = Math.max(body.length, minimumCountedLength)

    if (this.cachedUsedBytes + counted > maximumEventsLength) {
      return refuse(socket, 'This wallet is full')
    }

    const { sequence } = this.ctx.storage.sql
      .exec<{ sequence: number }>(
        'INSERT INTO messages (author, body) VALUES (?, ?) RETURNING sequence',
        author,
        body,
      )
      .one()

    this.cachedUsedBytes += counted
    this.cachedIsEmpty = false

    const payload = JSON.stringify({
      type: 'message',
      sequence,
      author,
      body,
    } satisfies ServerMessage)

    for (const peer of this.ctx.getWebSockets()) {
      if (attachmentOf(peer).author !== null && peer.readyState === WebSocket.OPEN) {
        peer.send(payload)
      }
    }

    if (sequence === 1) await this.ctx.storage.deleteAlarm()
  }

  private isEmpty(): boolean {
    this.cachedIsEmpty ??=
      this.ctx.storage.sql.exec('SELECT 1 FROM messages LIMIT 1').toArray().length === 0

    return this.cachedIsEmpty
  }

  private async expireEmpty(): Promise<void> {
    const seconds = this.env.EMPTY_WALLET_SECONDS

    if (!isCount(seconds) || seconds === 0) {
      throw new Error('EMPTY_WALLET_SECONDS must be a positive whole number')
    }

    await this.ctx.storage.setAlarm(Date.now() + seconds * 1000)
  }

  private createTables(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS claim (id INTEGER PRIMARY KEY CHECK (id = 1), token_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS author_secret (id INTEGER PRIMARY KEY CHECK (id = 1), secret TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (sequence INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL, body TEXT NOT NULL);
    `)
  }
}

function attachmentOf(socket: WebSocket): Attachment {
  return socket.deserializeAttachment() as Attachment
}

function send(socket: WebSocket, message: ServerMessage): void {
  socket.send(JSON.stringify(message))
}

function refuse(socket: WebSocket, message: string): void {
  send(socket, { type: 'error', message })
  socket.close(1008, message)
}
