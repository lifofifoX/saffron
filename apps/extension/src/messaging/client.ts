import { browser } from 'wxt/browser'
import type {
  OperationErrorCode,
  OperationMap,
  OperationName,
  OperationRequest,
  OperationResponse,
} from './operations'
import { messageVersion } from './version'

// Only the service worker of another build leaves a page's operation unanswered.
const differentBuild =
  "This page and Saffron's background are from different builds. Reload Saffron at chrome://extensions."

export class OperationError extends Error {
  readonly code: OperationErrorCode | null

  constructor(message: string, code: OperationErrorCode | null) {
    super(message)
    this.name = 'OperationError'
    this.code = code
  }
}

export async function sendOperation<Name extends OperationName>(
  operation: Name,
  payload: OperationMap[Name]['request'],
  shownWalletId: string | null = null,
): Promise<OperationMap[Name]['response']> {
  const request: OperationRequest<Name> = {
    version: messageVersion,
    operation,
    payload,
    shownWalletId,
  }
  const response = (await browser.runtime.sendMessage(request)) as
    | OperationResponse<Name>
    | undefined

  if (!response) throw new OperationError(differentBuild, null)
  if (!response.ok) throw new OperationError(response.error, response.code ?? null)

  return response.result
}
