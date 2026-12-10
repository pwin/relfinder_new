import type { SearchEngine } from '@/search/engine'

interface Props {
  engine: SearchEngine
  onOpenLog: () => void
}

/** The original's status box, top right: what is happening, and the way into the log. */
export default function StatusPill({ engine, onOpenLog }: Props) {
  const { status, model } = engine
  const paths = model.paths.length
  const shown = model.visiblePathCount
  let text: string
  if (status.searching && status.pathDone >= status.pathQueries && status.pathQueries > 0) {
    text = `Fetching labels and classes · ${paths} paths`
  } else if (status.searching) {
    text = `Searching for relations · ${status.pathDone}/${status.pathQueries} queries · ${paths} paths`
  } else if (status.pathQueries && !paths) {
    text = status.failed ? 'No relation found · some queries failed' : 'No relation found'
  } else if (paths) {
    const secs = status.startedAt && status.finishedAt ? ` · ${((status.finishedAt - status.startedAt) / 1000).toFixed(1)} s` : ''
    text = `Idle · ${shown === paths ? paths : `${shown} of ${paths}`} paths${secs}`
  } else {
    text = 'Idle'
  }
  return (
    <div className="status-stack">
      <button className={'status-pill' + (status.failed ? ' warn' : '')} onClick={onOpenLog} title="Open the query log">
        {status.searching && <span className="spinner" aria-hidden />}
        <span>{text}</span>
        {status.failed > 0 && <span className="status-failed">{status.failed} failed</span>}
      </button>
      {status.searching && (
        <button className="secondary stop" onClick={() => engine.stop()}>
          Stop
        </button>
      )}
      {model.autoHidden > 0 && (
        <button
          className="secondary notice"
          onClick={() => model.revealAutoHidden()}
          title="The original's rule: once the graph is full, new link types and lengths start hidden"
        >
          {model.autoHidden} new link types or lengths hidden · show all
        </button>
      )}
      {status.note && <div className="status-note">{status.note}</div>}
    </div>
  )
}
