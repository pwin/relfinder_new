/**
 * A queue per source, each with its own limit on requests in flight, served in priority
 * order.
 *
 * The original sent every query of a search at once and let the Flash Player sort it out, so
 * a slow four-link query could hold a connection that a one-link query was waiting for. Here
 * the shortest shapes go first on every source, labels jump the queue because they are what
 * makes the graph readable, and one source's slow endpoint never delays another's.
 */

export interface Job {
  priority: number
  seq: number
  run: (signal: AbortSignal) => Promise<void>
  /** Called instead of `run` when the job is dropped from the queue unrun. */
  cancel?: () => void
}

interface Lane {
  limit: number
  running: number
  queue: Job[]
}

export class Scheduler {
  private lanes = new Map<string, Lane>()
  private controller = new AbortController()
  private seq = 0
  private idleListeners = new Set<() => void>()
  private changeListeners = new Set<() => void>()

  setLimit(sourceId: string, limit: number): void {
    this.lane(sourceId).limit = Math.max(1, limit)
    this.pump(sourceId)
  }

  get signal(): AbortSignal {
    return this.controller.signal
  }

  add(sourceId: string, priority: number, run: Job['run'], cancel?: Job['cancel']): void {
    const lane = this.lane(sourceId)
    const job: Job = { priority, seq: (this.seq += 1), run, cancel }
    // Binary insertion keeps the queue ordered by (priority, arrival).
    let lo = 0
    let hi = lane.queue.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      const q = lane.queue[mid]
      if (q.priority < priority || (q.priority === priority && q.seq < job.seq)) lo = mid + 1
      else hi = mid
    }
    lane.queue.splice(lo, 0, job)
    this.pump(sourceId)
    this.changed()
  }

  /** Drops everything queued and aborts everything in flight. */
  abort(): void {
    this.controller.abort()
    this.controller = new AbortController()
    for (const lane of this.lanes.values()) {
      const dropped = lane.queue
      lane.queue = []
      lane.running = 0
      for (const job of dropped) job.cancel?.()
    }
    this.changed()
    this.idle()
  }

  get queued(): number {
    let n = 0
    for (const lane of this.lanes.values()) n += lane.queue.length
    return n
  }

  get running(): number {
    let n = 0
    for (const lane of this.lanes.values()) n += lane.running
    return n
  }

  onIdle(fn: () => void): () => void {
    this.idleListeners.add(fn)
    return () => this.idleListeners.delete(fn)
  }

  onChange(fn: () => void): () => void {
    this.changeListeners.add(fn)
    return () => this.changeListeners.delete(fn)
  }

  private lane(sourceId: string): Lane {
    let lane = this.lanes.get(sourceId)
    if (!lane) {
      lane = { limit: 2, running: 0, queue: [] }
      this.lanes.set(sourceId, lane)
    }
    return lane
  }

  private pump(sourceId: string): void {
    const lane = this.lane(sourceId)
    const signal = this.controller.signal
    while (lane.running < lane.limit && lane.queue.length) {
      const job = lane.queue.shift()!
      lane.running += 1
      void job
        .run(signal)
        .catch(() => undefined)
        .finally(() => {
          // An abort has already reset the lane; a job from before it must not touch it.
          if (signal.aborted) return
          lane.running -= 1
          this.pump(sourceId)
          this.changed()
          if (this.queued === 0 && this.running === 0) this.idle()
        })
    }
  }

  private changed(): void {
    for (const fn of this.changeListeners) fn()
  }

  private idle(): void {
    for (const fn of this.idleListeners) fn()
  }
}
