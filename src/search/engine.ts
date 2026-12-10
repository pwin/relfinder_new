import { GraphModel } from '@/model/graphModel'
import { localName, type Rows, type Term } from '@/rdf/terms'
import { cacheGetMany, cachePutMany } from '@/sources/cache'
import { localStore } from '@/sources/local'
import { remoteSelect } from '@/sources/remote'
import type { SourceConfig } from '@/sources/types'
import {
  BATCH,
  detailsQuery,
  labelQuery,
  labelSubjectFor,
  mostSpecific,
  pickLabels,
  sameAsQuery,
  superClassQuery,
  typeQuery,
} from './enrich'
import { egoInterlinks, egoLinks, rowsToPaths, type FoundPath } from './parsePaths'
import { buildEgoLinksQuery, buildEgoQuery, buildPathQuery, shapesUpTo, type ShapeMode } from './pathQueries'
import { Scheduler } from './scheduler'

export interface Terminal {
  iri: string
  label: string
  /** The source whose lookup produced it, used when translating it for another source. */
  sourceId: string
}

export interface SearchSettings {
  /** The most links between two inputs. The original's `maxRelationLength + 1`. */
  maxLength: number
  mode: ShapeMode
  /** Rows per query. The original used 10. */
  limit: number
  avoidCycles: boolean
  allowLiterals: boolean
  autoHideAfter: number
  ignoredNodes: string[]
  /** Link types never followed, on every source, on top of each source's own list. */
  ignoredLinks: string[]
  /** The most neighbours fetched around an input given twice, per source. */
  egoLimit: number
}

export const DEFAULT_SETTINGS: SearchSettings = {
  maxLength: 3,
  mode: 'relfinder',
  limit: 20,
  avoidCycles: true,
  allowLiterals: false,
  autoHideAfter: 150,
  ignoredNodes: [],
  ignoredLinks: [],
  egoLimit: 100,
}

export type LogKind = 'path' | 'ego' | 'labels' | 'link labels' | 'types' | 'classes' | 'same-as'

export interface LogEntry {
  id: number
  sourceId: string
  kind: LogKind
  title: string
  query: string
  status: 'queued' | 'running' | 'done' | 'failed'
  ms?: number
  rows?: number
  added?: number
  cached?: boolean
  error?: string
}

export interface SearchStatus {
  searching: boolean
  queued: number
  running: number
  pathQueries: number
  pathDone: number
  failed: number
  startedAt?: number
  finishedAt?: number
  note?: string
}

type EnrichKind = 'labels' | 'preds' | 'types' | 'classes' | 'classLabels'

const LOG_LIMIT = 2000

/** The cache key prefix for one kind of answer from one source, with every setting that shapes it. */
function enrichKey(source: SourceConfig, kind: EnrichKind): string {
  const where = `${source.endpoint}|${source.defaultGraph}`
  switch (kind) {
    case 'labels':
    case 'classLabels':
      return `L|${where}|${source.language}|${source.labelPredicates.join(' ')}|`
    case 'preds':
      return `P|${where}|${source.language}|${source.labelPredicates.join(' ')}|${source.predicateLabelMap.flat().join(' ')}|`
    case 'types':
      return `T|${where}|${source.typePredicate}|${source.classNamespaces.join(' ')}|`
    case 'classes':
      return `S|${where}|${source.subClassPredicate}|`
  }
}

export class SearchEngine {
  readonly model = new GraphModel()
  readonly scheduler = new Scheduler()
  log: LogEntry[] = []
  status: SearchStatus = { searching: false, queued: 0, running: 0, pathQueries: 0, pathDone: 0, failed: 0 }
  version = 0

  private sources = new Map<string, SourceConfig>()
  private generation = 0
  private logSeq = 0
  private listeners = new Set<() => void>()
  private notifyPending = false
  private pending = new Map<string, Record<EnrichKind, Set<string>>>()
  private requested = new Map<string, Record<EnrichKind, Set<string>>>()
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  /** Per source: class → its direct superclasses, and the classes whose superclasses are known. */
  private supers = new Map<string, Map<string, Set<string>>>()
  private classesKnown = new Map<string, Set<string>>()
  /** Per node, per source: the types that source gave it. */
  private nodeTypes = new Map<string, Map<string, string[]>>()
  /** Batches looking in the cache, not yet queued. */
  private enriching = 0

  constructor() {
    this.scheduler.onChange(() => this.touch())
    this.scheduler.onIdle(() => {
      this.maybeFinish()
      this.touch()
    })
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = (): number => this.version

  /**
   * Starts a search between every pair of inputs, on every enabled source, and builds the ego
   * network of each input in `ego` (those given more than once).
   *
   * With `accumulate`, the current graph stays and the new results join it — the original's
   * answer "No" to "clear all old results before searching?".
   */
  search(terminals: Terminal[], sources: SourceConfig[], settings: SearchSettings, accumulate: boolean, ego: string[] = []): void {
    if (!accumulate) this.reset()
    const generation = this.generation
    const usable = sources.filter(s => s.enabled && (s.kind === 'local' ? localStore.hasData : !!s.endpoint))
    for (const s of usable) {
      this.sources.set(s.id, s)
      this.model.sourceLabels.set(s.id, s.name)
      this.scheduler.setLimit(s.id, s.concurrency)
    }
    this.model.autoHideAfter = settings.autoHideAfter
    this.model.setTerminals(terminals)
    this.status = {
      ...this.status,
      searching: usable.length > 0,
      startedAt: performance.now(),
      finishedAt: undefined,
      note: usable.length ? undefined : 'No source is enabled and ready. Load data into the local store or enable an endpoint.',
    }
    this.touch()
    for (const source of usable) void this.searchSource(source, terminals, ego, settings, generation)
  }

  stop(): void {
    for (const e of this.log) {
      if (e.status === 'running') {
        e.status = 'failed'
        e.error = 'stopped while waiting for the answer'
      }
    }
    this.scheduler.abort()
    this.status.searching = false
    this.status.finishedAt = performance.now()
    this.touch()
  }

  /** Everything known about one resource, for the info panel. Not queued: someone is waiting. */
  async details(nodeId: string): Promise<{ sourceId: string; rows: { p: string; o: Term }[] }[]> {
    const node = this.model.nodes.get(nodeId)
    if (!node || node.kind !== 'iri') return []
    const out: { sourceId: string; rows: { p: string; o: Term }[] }[] = []
    const ids = [...node.sources].filter(id => this.sources.has(id)).slice(0, 3)
    if (!ids.length) ids.push(...[...this.sources.keys()].slice(0, 1))
    await Promise.all(
      ids.map(async id => {
        const source = this.sources.get(id)
        if (!source) return
        const iris = [nodeId, ...node.aliases].filter(iri => source.kind === 'local' || !source.resourceNamespace || iri.startsWith(source.resourceNamespace) || iri === nodeId)
        for (const iri of iris.slice(0, 2)) {
          try {
            const { rows } = await this.select(source, detailsQuery(iri), AbortSignal.timeout(20_000))
            out.push({ sourceId: id, rows: rows.rows.filter(r => r.p?.t === 'iri' && r.o).map(r => ({ p: r.p.v, o: r.o })) })
          } catch {
            // Details are a courtesy; the graph does not depend on them.
          }
        }
      }),
    )
    return out
  }

  private reset(): void {
    this.scheduler.abort()
    this.generation += 1
    this.model.clear()
    this.sources.clear()
    this.pending.clear()
    this.requested.clear()
    this.supers.clear()
    this.classesKnown.clear()
    this.nodeTypes.clear()
    clearTimeout(this.flushTimer)
    this.status = { searching: false, queued: 0, running: 0, pathQueries: 0, pathDone: 0, failed: 0 }
  }

  private async searchSource(
    source: SourceConfig,
    terminals: Terminal[],
    ego: string[],
    settings: SearchSettings,
    generation: number,
  ) {
    const aligned = await Promise.all(terminals.map(t => this.align(source, t, generation)))
    if (generation !== this.generation) return
    terminals.forEach((t, i) => {
      if (aligned[i]) this.model.addAlias(aligned[i]!, t.iri)
    })
    // An input given only by its IRI (from a link, say) still gets its real name.
    const unnamed = aligned.filter((iri, i): iri is string => !!iri && !this.model.nodes.get(terminals[i].iri)?.labelFromData)
    if (unnamed.length) this.want(source.id, 'labels', unnamed)

    const opts = {
      limit: settings.limit,
      ignoredPredicates: [...new Set([...source.ignoredPredicates, ...(settings.ignoredLinks ?? [])])],
      predicateNamespaces: source.predicateNamespaces,
      ignoredNodes: settings.ignoredNodes,
      avoidCycles: settings.avoidCycles,
      allowLiterals: settings.allowLiterals,
    }
    let skipped = 0
    for (const shape of shapesUpTo(settings.maxLength, settings.mode)) {
      for (let i = 0; i < terminals.length; i += 1) {
        for (let j = i + 1; j < terminals.length; j += 1) {
          const a = aligned[i]
          const b = aligned[j]
          if (!a || !b) {
            skipped += 1
            continue
          }
          const query = buildPathQuery(a, b, shape, opts)
          const arrows = shape.dirs.map(d => (d === 1 ? '→' : '←')).join('')
          const title = `${terminals[i].label} ${arrows} ${terminals[j].label}`
          this.status.pathQueries += 1
          // Shortest first; within a length, the order shapesFor gave (straight runs first).
          void this.run('path', source, title, query, 10 * shape.length, generation, rows => {
            return this.absorb(rowsToPaths(rows.rows, a, b, shape, source.id, this.model.alias), source)
          }).finally(() => {
            if (generation === this.generation) this.status.pathDone += 1
          })
        }
      }
    }

    // The ego network of each input given more than once: everything it is the subject of,
    // then the links among those neighbours. The second query needs the first one's answer.
    for (const x of ego) {
      const i = terminals.findIndex(t => t.iri === x)
      const ax = i >= 0 ? aligned[i] : undefined
      if (!ax) {
        skipped += 1
        continue
      }
      this.searchEgo(source, ax, terminals[i].label || localName(x), settings, generation)
    }

    if (skipped) {
      this.status.note = `${source.name}: ${skipped} queries skipped because an input has no equivalent there (no owl:sameAs found).`
      this.touch()
    }
  }

  /**
   * Adds the ego network of a node already in the graph — what double-clicking it does. The
   * current graph stays. Asked of every source that found the node, or of every source for an
   * input, using that source's own IRI for it where `owl:sameAs` supplied one.
   */
  expand(nodeId: string, sources: SourceConfig[], settings: SearchSettings): boolean {
    const node = this.model.nodes.get(nodeId)
    if (!node || node.kind !== 'iri') return false
    const generation = this.generation
    const usable = sources.filter(s => s.enabled && (s.kind === 'local' ? localStore.hasData : !!s.endpoint))
    const asked = usable.filter(s => node.terminal >= 0 || node.sources.has(s.id))
    if (!asked.length) return false
    for (const s of asked) {
      this.sources.set(s.id, s)
      this.model.sourceLabels.set(s.id, s.name)
      this.scheduler.setLimit(s.id, s.concurrency)
    }
    this.status = { ...this.status, searching: true, startedAt: performance.now(), finishedAt: undefined, note: undefined }
    for (const source of asked) {
      const own = [...node.aliases].find(a => source.resourceNamespace && a.startsWith(source.resourceNamespace)) ?? nodeId
      this.searchEgo(source, own, node.label, settings, generation)
    }
    this.touch()
    return true
  }

  /** Everything `x` is the subject of on one source, then the links among those neighbours. */
  private searchEgo(source: SourceConfig, x: string, label: string, settings: SearchSettings, generation: number): void {
    const opts = {
      limit: settings.egoLimit,
      // The node's own name is already on its box; repeating it as a neighbour says nothing.
      ignoredPredicates: [...new Set([...source.ignoredPredicates, ...(settings.ignoredLinks ?? []), ...source.labelPredicates])],
      predicateNamespaces: source.predicateNamespaces,
      ignoredNodes: settings.ignoredNodes,
      language: source.language,
    }
    const done = () => {
      if (generation === this.generation) this.status.pathDone += 1
    }
    this.status.pathQueries += 2
    // The second query needs the first one's answer, so it is queued from inside it.
    void this.run('ego', source, `everything ${label} links to`, buildEgoQuery(x, opts), 10, generation, rows => {
      const { paths, neighbours } = egoLinks(rows.rows, x, source.id, this.model.alias)
      const added = this.absorb(paths, source)
      const around = [...neighbours.keys()]
      if (!around.length) done()
      else {
        const query = buildEgoLinksQuery(x, around, { ...opts, limit: settings.egoLimit * 5 })
        void this.run('ego', source, `links among ${label}'s neighbours`, query, 15, generation, more =>
          this.absorb(egoInterlinks(more.rows, x, neighbours, source.id, this.model.alias), source),
        ).finally(done)
      }
      return added
    })
      .then(rows => {
        // A first query that failed never sent the second.
        if (!rows) done()
      })
      .finally(done)
  }

  /** Adds found paths to the graph and asks for the labels and classes of what they found. */
  private absorb(found: FoundPath[], source: SourceConfig): number {
    const added = this.model.addPaths(found, source.id)
    const nodes = new Set<string>()
    const preds = new Set<string>()
    for (const fp of found) {
      const last = fp.nodes.length - 1
      fp.nodes.forEach((id, k) => {
        const isFound = k > 0 && (fp.kind === 'ego' || k < last)
        if (isFound && fp.terms[k - 1]?.t === 'iri') nodes.add(id)
      })
      for (const s of fp.steps) preds.add(s.p)
    }
    this.want(source.id, 'labels', nodes)
    this.want(source.id, 'types', nodes)
    this.want(source.id, 'preds', preds)
    return added
  }

  /**
   * The input's IRI in this source's terms. A DBpedia resource searched in Wikidata needs its
   * Wikidata item, and the other way round; `owl:sameAs` supplies it. Asks the source itself
   * first, then the source the input came from.
   */
  private async align(source: SourceConfig, t: Terminal, generation: number): Promise<string | undefined> {
    const ns = source.resourceNamespace
    if (source.kind === 'local' || !ns || t.iri.startsWith(ns)) return t.iri
    const pick = (rows?: Rows) => (rows?.rows[0]?.x?.t === 'iri' ? rows.rows[0].x.v : undefined)
    const own = pick(
      await this.run('same-as', source, `${t.label} in ${source.name}`, sameAsQuery(source, t.iri, ns, true), -1, generation),
    )
    if (own) return own
    const origin = this.sources.get(t.sourceId)
    if (!origin || origin.id === source.id) return undefined
    return pick(
      await this.run('same-as', origin, `${t.label} in ${source.name}`, sameAsQuery(origin, t.iri, ns, false), -1, generation),
    )
  }

  private select(source: SourceConfig, query: string, signal: AbortSignal): Promise<{ rows: Rows; cached: boolean }> {
    if (source.kind === 'local') return localStore.select(query).then(rows => ({ rows, cached: false }))
    return remoteSelect(source, query, signal)
  }

  /**
   * Queues one query and resolves with its rows, or undefined if it failed or the search was
   * replaced. `apply` runs only for a current search, and may return how many paths it added.
   */
  private run(
    kind: LogKind,
    source: SourceConfig,
    title: string,
    query: string,
    priority: number,
    generation: number,
    apply?: (rows: Rows) => number | void,
  ): Promise<Rows | undefined> {
    const entry: LogEntry = { id: (this.logSeq += 1), sourceId: source.id, kind, title, query, status: 'queued' }
    this.log.push(entry)
    if (this.log.length > LOG_LIMIT) this.log.splice(0, this.log.length - LOG_LIMIT)
    this.touch()
    return new Promise(resolve => {
      this.scheduler.add(source.id, priority, async signal => {
        if (generation !== this.generation) return resolve(undefined)
        entry.status = 'running'
        const started = performance.now()
        try {
          const { rows, cached } = await this.select(source, query, signal)
          if (signal.aborted || generation !== this.generation) return resolve(undefined)
          entry.status = 'done'
          entry.ms = Math.round(performance.now() - started)
          entry.rows = rows.rows.length
          entry.cached = cached
          const added = apply?.(rows)
          if (typeof added === 'number') entry.added = added
          resolve(rows)
        } catch (error) {
          if (signal.aborted || generation !== this.generation) return resolve(undefined)
          entry.status = 'failed'
          entry.ms = Math.round(performance.now() - started)
          entry.error = error instanceof Error ? error.message : String(error)
          this.status.failed += 1
          resolve(undefined)
        } finally {
          this.touch()
        }
      }, () => {
        if (entry.status === 'queued') {
          entry.status = 'failed'
          entry.error = 'stopped before it was sent'
        }
        resolve(undefined)
      })
    })
  }

  private sets(map: Map<string, Record<EnrichKind, Set<string>>>, sourceId: string): Record<EnrichKind, Set<string>> {
    let s = map.get(sourceId)
    if (!s) {
      s = { labels: new Set(), preds: new Set(), types: new Set(), classes: new Set(), classLabels: new Set() }
      map.set(sourceId, s)
    }
    return s
  }

  /** Asks for labels or classes of these, once each, in the next batch. */
  private want(sourceId: string, kind: EnrichKind, ids: Iterable<string>): void {
    const pending = this.sets(this.pending, sourceId)[kind]
    const requested = this.sets(this.requested, sourceId)[kind]
    let size = 0
    for (const id of ids) {
      if (requested.has(id)) continue
      if (kind === 'labels' && this.model.nodes.get(id)?.labelFromData) continue
      pending.add(id)
      size = pending.size
    }
    if (size >= BATCH) this.flush()
    else if (size && this.flushTimer === undefined) this.flushTimer = setTimeout(() => this.flush(), 60)
  }

  private flush(): void {
    clearTimeout(this.flushTimer)
    this.flushTimer = undefined
    const generation = this.generation
    for (const [sourceId, kinds] of this.pending) {
      const source = this.sources.get(sourceId)
      if (!source) continue
      const requested = this.sets(this.requested, sourceId)
      for (const kind of Object.keys(kinds) as EnrichKind[]) {
        const ids = [...kinds[kind]]
        kinds[kind].clear()
        for (const id of ids) requested[kind].add(id)
        for (let i = 0; i < ids.length; i += BATCH) void this.enrich(source, kind, ids.slice(i, i + BATCH), generation)
      }
    }
    this.maybeFinish()
  }

  /** Done once nothing is queued, in flight, waiting to be batched or waiting on the cache. */
  private maybeFinish(): void {
    if (
      this.status.searching &&
      this.flushTimer === undefined &&
      this.enriching === 0 &&
      this.scheduler.queued === 0 &&
      this.scheduler.running === 0
    ) {
      this.status.searching = false
      this.status.finishedAt = performance.now()
      this.touch()
    }
  }

  /**
   * One batch of labels, types or superclasses.
   *
   * Answers are cached per resource, not per query. Which resources share a batch depends on
   * the order the path queries happen to answer in, so a repeated search seldom sends the same
   * batch twice — but it asks about the same resources, and those answers can be reused.
   * Only for remote sources: the local store's data changes whenever a file is loaded.
   */
  private async enrich(source: SourceConfig, kind: EnrichKind, ids: string[], generation: number): Promise<void> {
    this.enriching += 1
    try {
      const prefix = enrichKey(source, kind)
      let todo = ids
      if (source.kind === 'remote') {
        const hits = await cacheGetMany(ids.map(id => prefix + id))
        if (generation !== this.generation) return
        const found = new Map<string, unknown>()
        for (const id of ids) if (hits.has(prefix + id)) found.set(id, hits.get(prefix + id))
        if (found.size) this.applyEnrichment(source, kind, found)
        todo = ids.filter(id => !found.has(id))
      }
      if (!todo.length) return
      const { log, title, query, priority, parse } = this.enrichQuery(source, kind, todo)
      void this.run(log, source, title, query, priority, generation, rows => {
        const answers = parse(rows)
        if (source.kind === 'remote') cachePutMany([...answers].map(([id, v]) => [prefix + id, v]))
        this.applyEnrichment(source, kind, answers)
      }).then(rows => {
        // A failed superclass query must not leave its nodes waiting for classes for ever.
        if (!rows && kind === 'classes' && generation === this.generation) this.applyEnrichment(source, kind, new Map(todo.map(c => [c, []])))
      })
    } finally {
      this.enriching -= 1
      this.maybeFinish()
    }
  }

  /** The query for a batch, and how to read its rows as one answer per resource asked about. */
  private enrichQuery(
    source: SourceConfig,
    kind: EnrichKind,
    ids: string[],
  ): { log: LogKind; title: string; query: string; priority: number; parse: (rows: Rows) => Map<string, unknown> } {
    const n = ids.length
    const every = <T,>(fill: (id: string) => T) => new Map<string, unknown>(ids.map(id => [id, fill(id)]))
    switch (kind) {
      case 'labels':
      case 'classLabels':
        return {
          log: 'labels',
          title: kind === 'labels' ? `${n} labels` : `${n} class labels`,
          query: labelQuery(source, ids),
          priority: kind === 'labels' ? 0 : 1,
          parse: rows => {
            const labels = pickLabels(source, rows.rows)
            return every(id => labels.get(id) ?? null)
          },
        }
      case 'preds': {
        const subject = new Map(ids.map(p => [p, labelSubjectFor(source, p)]))
        return {
          log: 'link labels',
          title: `${n} link labels`,
          query: labelQuery(source, [...new Set(subject.values())]),
          priority: 0,
          parse: rows => {
            const labels = pickLabels(source, rows.rows)
            return every(p => labels.get(subject.get(p)!) ?? null)
          },
        }
      }
      case 'types':
        return {
          log: 'types',
          title: `${n} types`,
          query: typeQuery(source, ids),
          priority: 1,
          parse: rows => {
            const out = every<string[]>(() => [])
            for (const r of rows.rows) if (r.s && r.c) (out.get(r.s.v) as string[] | undefined)?.push(r.c.v)
            return out
          },
        }
      case 'classes':
        return {
          log: 'classes',
          title: `${n} superclasses`,
          query: superClassQuery(source, ids),
          priority: 1,
          parse: rows => {
            const out = every<string[]>(() => [])
            for (const r of rows.rows) if (r.c && r.super) (out.get(r.c.v) as string[] | undefined)?.push(r.super.v)
            return out
          },
        }
    }
  }

  private applyEnrichment(source: SourceConfig, kind: EnrichKind, answers: Map<string, unknown>): void {
    switch (kind) {
      case 'labels': {
        const labels = new Map<string, string>()
        for (const [id, l] of answers) if (typeof l === 'string') labels.set(id, l)
        if (labels.size) this.model.setLabels(labels)
        return
      }
      case 'classLabels':
        this.model.setClassLabels(new Map([...answers].map(([id, l]) => [id, typeof l === 'string' ? l : localName(id)])))
        return
      case 'preds': {
        const labels = new Map<string, string>()
        for (const [id, l] of answers) if (typeof l === 'string') labels.set(id, l)
        if (labels.size) this.model.setPredicateLabels(labels)
        return
      }
      case 'types': {
        const classes = new Set<string>()
        for (const [id, value] of answers) {
          const types = value as string[]
          let perSource = this.nodeTypes.get(id)
          if (!perSource) this.nodeTypes.set(id, (perSource = new Map()))
          perSource.set(source.id, types)
          for (const c of types) classes.add(c)
        }
        const known = this.classesKnown.get(source.id)
        const unknown = [...classes].filter(c => !known?.has(c))
        if (unknown.length) {
          this.want(source.id, 'classes', unknown)
          this.want(source.id, 'classLabels', unknown)
        }
        this.updateClasses(answers.keys())
        return
      }
      case 'classes': {
        let map = this.supers.get(source.id)
        if (!map) this.supers.set(source.id, (map = new Map()))
        let known = this.classesKnown.get(source.id)
        if (!known) this.classesKnown.set(source.id, (known = new Set()))
        for (const [c, value] of answers) {
          known.add(c)
          if ((value as string[]).length) map.set(c, new Set([...(map.get(c) ?? []), ...(value as string[])]))
        }
        const affected: string[] = []
        for (const [node, perSource] of this.nodeTypes) {
          if (perSource.get(source.id)?.some(c => answers.has(c))) affected.push(node)
        }
        this.updateClasses(affected)
        return
      }
    }
  }

  /** Sets each node's classes once every source that typed it knows its classes' parents. */
  private updateClasses(nodeIds: Iterable<string>): void {
    const update = new Map<string, { types: string[]; classes: string[] }>()
    for (const id of nodeIds) {
      const perSource = this.nodeTypes.get(id)
      if (!perSource) continue
      const types = new Set<string>()
      const classes = new Set<string>()
      let ready = true
      for (const [sourceId, t] of perSource) {
        const known = this.classesKnown.get(sourceId)
        if (t.some(c => !known?.has(c))) {
          ready = false
          break
        }
        t.forEach(c => types.add(c))
        mostSpecific(t, this.supers.get(sourceId) ?? new Map()).forEach(c => classes.add(c))
      }
      if (ready) update.set(id, { types: [...types], classes: [...classes] })
    }
    if (update.size) this.model.setClasses(update)
  }

  private touch(): void {
    this.status.queued = this.scheduler.queued
    this.status.running = this.scheduler.running
    this.version += 1
    if (this.notifyPending) return
    this.notifyPending = true
    const flush = () => {
      this.notifyPending = false
      for (const fn of this.listeners) fn()
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(flush)
    else queueMicrotask(flush)
  }
}
