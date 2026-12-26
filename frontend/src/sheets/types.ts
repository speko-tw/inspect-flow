// 查驗單（SHT）資料層的型別入口。
//
// 契約型別由後端 schema 產生（contract.generated.ts）；這裡只重新匯出，並
// 加上「從端點表推導呼叫與回應型別」的輔助型別，讓 client 與 mock 共用。

import type { Models, endpoints } from './contract.generated'

export * from './contract.generated'

/** 端點識別，對應規格端點總表（例如 `zones.list`、`sheets.create_batch`）。 */
export type EndpointId = keyof typeof endpoints

type Spec<K extends EndpointId> = (typeof endpoints)[K]
type ModelOf<N> = N extends keyof Models ? Models[N] : never

export type QueryOf<K extends EndpointId> = ModelOf<Spec<K>['query']>
export type RequestOf<K extends EndpointId> = ModelOf<Spec<K>['request']>
export type ResponseOf<K extends EndpointId> = ModelOf<Spec<K>['response']>
export type ConflictOf<K extends EndpointId> = ModelOf<Spec<K>['conflict']>

/** 沒有回應本文（204）的端點回傳 `undefined`。 */
export type ResultOf<K extends EndpointId> = [ResponseOf<K>] extends [never]
  ? undefined
  : ResponseOf<K>

type PathParamsOf<P extends string> =
  P extends `${string}{${infer Name}}${infer Rest}`
    ? { [N in Name]: string } & PathParamsOf<Rest>
    : unknown

type PathArgs<K extends EndpointId> = keyof PathParamsOf<
  Spec<K>['path']
> extends never
  ? { path?: undefined }
  : { path: PathParamsOf<Spec<K>['path']> }

type BodyArgs<K extends EndpointId> = [RequestOf<K>] extends [never]
  ? { body?: undefined }
  : { body: RequestOf<K> }

type QueryArgs<K extends EndpointId> = [QueryOf<K>] extends [never]
  ? { query?: undefined }
  : { query?: QueryOf<K> }

// 需要冪等鍵的端點必須由呼叫端給鍵：重試時沿用同一把，伺服器才認得是
// 同一次請求（SHT-R22）。
type KeyArgs<K extends EndpointId> = Spec<K>['idempotent'] extends true
  ? { idempotencyKey: string }
  : { idempotencyKey?: undefined }

type FileArgs<K extends EndpointId> = Spec<K>['multipart'] extends true
  ? { file: Blob }
  : { file?: undefined }

/** 呼叫一個端點需要的參數，全部由端點表推導。 */
export type CallArgs<K extends EndpointId> = PathArgs<K> &
  BodyArgs<K> &
  QueryArgs<K> &
  KeyArgs<K> &
  FileArgs<K> & { signal?: AbortSignal }

/**
 * 呼叫結果：`status` 是實際的成功碼（例如結果寫入 201 或 200）；
 * `replayed` 為真代表伺服器以 `Idempotent-Replay` 回放了先前的回應。
 */
export interface CallResult<K extends EndpointId> {
  status: number
  replayed: boolean
  data: ResultOf<K>
}

/** 送出一次呼叫；真實實作走 HTTP，假資料實作在記憶體內回答。 */
export type Transport = <K extends EndpointId>(
  id: K,
  args: CallArgs<K>,
) => Promise<CallResult<K>>

/** 角色（專案內四層），假資料用來決定可用動作。 */
export type SheetRole = 'viewer' | 'inspector' | 'engineer' | 'manager'
