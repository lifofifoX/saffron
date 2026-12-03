import type {
  CollectRequest,
  CompileRequest,
  DeriveRequest,
  FinalizeRequest,
  PsbtRequest,
} from '@saffron/miniscript'

export type EngineCall =
  | { kind: 'compile'; request: CompileRequest }
  | { kind: 'derive'; request: DeriveRequest }
  | { kind: 'update'; request: PsbtRequest }
  | { kind: 'collect'; request: CollectRequest }
  | { kind: 'finalize'; request: FinalizeRequest }

export type EngineRequest = EngineCall & { id: number }

export type EngineMessage =
  | { kind: 'loaded' }
  | { kind: 'load-failed'; error: string }
  | { kind: 'started'; id: number }
  | ({ kind: 'reply'; id: number } & ({ ok: true; result: unknown } | { ok: false; error: string }))
