import type { Rows } from '@/rdf/terms'
import type { StoreStats, WorkerCall, WorkerResponse } from './localProtocol'

/**
 * The page's side of the local store. One worker, created on first use, answering requests
 * in the order they were sent.
 */
class LocalStoreClient {
  private worker: Worker | undefined
  private seq = 0
  private waiting = new Map<
    number,
    { resolve: (v: unknown) => void; reject: (e: Error) => void; progress?: (msg: string) => void }
  >()
  private listeners = new Set<(stats: StoreStats) => void>()
  stats: StoreStats = { size: 0, files: [], indexed: 0 }

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./store.worker.ts', import.meta.url), { type: 'module', name: 'holos-store' })
      this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data
        const entry = this.waiting.get(msg.id)
        if (!entry) return
        if ('progress' in msg) {
          entry.progress?.(msg.progress)
          return
        }
        this.waiting.delete(msg.id)
        if (msg.ok) entry.resolve(msg.result)
        else entry.reject(new Error(msg.error))
      }
      this.worker.onerror = event => {
        const error = new Error(event.message || 'the local store stopped')
        for (const entry of this.waiting.values()) entry.reject(error)
        this.waiting.clear()
      }
    }
    return this.worker
  }

  private call<T>(request: WorkerCall, progress?: (msg: string) => void): Promise<T> {
    const id = (this.seq += 1)
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject, progress })
      this.w.postMessage({ ...request, id })
    })
  }

  subscribe(fn: (stats: StoreStats) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private publish(stats: StoreStats): StoreStats {
    this.stats = stats
    for (const fn of this.listeners) fn(stats)
    return stats
  }

  async load(
    input: { files?: File[]; url?: string; text?: string; name?: string; format?: string },
    language: string,
    progress?: (msg: string) => void,
  ): Promise<StoreStats> {
    return this.publish(await this.call<StoreStats>({ op: 'load', ...input, language }, progress))
  }

  select(query: string): Promise<Rows> {
    return this.call<Rows>({ op: 'select', query })
  }

  lookup(text: string, limit = 12): Promise<{ iri: string; label: string }[]> {
    if (!this.stats.size) return Promise.resolve([])
    return this.call({ op: 'lookup', text, limit })
  }

  async clear(): Promise<void> {
    await this.call({ op: 'clear' })
    this.publish({ size: 0, files: [], indexed: 0 })
  }

  get hasData(): boolean {
    return this.stats.size > 0
  }
}

export const localStore = new LocalStoreClient()
