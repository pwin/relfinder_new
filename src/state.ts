import { DEFAULT_SETTINGS, type SearchSettings } from '@/search/engine'
import { defaultSources, localSource, MAX_REMOTE_SOURCES, presetSource, type SourceConfig } from '@/sources/types'

/**
 * What survives a reload: sources and search settings, in localStorage. Every access is
 * wrapped, because storage is missing or throws in private windows and some embedded
 * browsers, and the app must start regardless.
 */

const SOURCES_KEY = 'relfinder-wasm.sources.v1'
const SETTINGS_KEY = 'relfinder-wasm.settings.v1'

function read<T>(key: string): T | undefined {
  try {
    const text = localStorage.getItem(key)
    return text ? (JSON.parse(text) as T) : undefined
  } catch {
    return undefined
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not remembered; nothing else depends on it.
  }
}

export function loadSources(): SourceConfig[] {
  const saved = read<SourceConfig[]>(SOURCES_KEY)
  if (!Array.isArray(saved) || !saved.length) return defaultSources()
  const local = saved.find(s => s.kind === 'local') ?? localSource()
  const remotes = saved.filter(s => s.kind === 'remote').slice(0, MAX_REMOTE_SOURCES)
  // Fields added after a save take their defaults.
  return [
    { ...localSource(), ...local },
    ...remotes.map(r => ({ ...presetSource('generic', r.id, r.colour), ...r, kind: 'remote' as const })),
  ]
}

export function saveSources(sources: SourceConfig[]): void {
  write(SOURCES_KEY, sources)
}

export function loadSettings(): SearchSettings {
  return { ...DEFAULT_SETTINGS, ...(read<Partial<SearchSettings>>(SETTINGS_KEY) ?? {}) }
}

export function saveSettings(settings: SearchSettings): void {
  write(SETTINGS_KEY, settings)
}
