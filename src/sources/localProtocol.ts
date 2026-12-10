/** Messages between the page and the local store's worker. */

export type WorkerRequest =
  | {
      id: number
      op: 'load'
      files?: File[]
      url?: string
      text?: string
      name?: string
      format?: string
      language?: string
    }
  | { id: number; op: 'select'; query: string }
  | { id: number; op: 'lookup'; text: string; limit: number }
  | { id: number; op: 'clear' }
  | { id: number; op: 'stats' }

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never
export type WorkerCall = Distribute<WorkerRequest>

export type WorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: string }

export interface LoadedFile {
  name: string
  quads: number
  ms: number
}

export interface StoreStats {
  size: number
  dictionarySize?: number
  files: LoadedFile[]
  indexed: number
  added?: number
}
