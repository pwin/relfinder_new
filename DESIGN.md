# How this replicates RelFinder

This is the working-out behind the app. [ORIGINAL-RELFINDER.md](ORIGINAL-RELFINDER.md) describes what the Flash original did, with links to its source. This note covers:

- what was kept;
- what was changed and why;
- how the pieces fit together.

## What was kept, and where it lives now

| Original behaviour | Here |
|---|---|
| Every pair of inputs searched (`SPARQLConnection.findRelations`) | `SearchEngine.searchSource`, `src/search/engine.ts` |
| One query per path shape: direct both ways, and meeting at a middle node both ways, so 2*n* shapes for length *n* (`SPARQLQueryBuilder.getQueries`) | `shapesFor(n, 'relfinder')` in `src/search/pathQueries.ts`; tested to give exactly 2*n* shapes with at most one change of direction |
| `!isLiteral` on intermediates; `avoidCycles = 2` (no intermediate equal to an input or to another intermediate); ignored properties | `buildPathQuery` |
| Results per query (`LIMIT 10`) and maximum length (`maxRelationLength + 1`) | Both on screen. Defaults are 20 results and 3 links, the original's effective depth. |
| Labels from the URI until the real label arrives | `localName` in `src/rdf/terms.ts`. Guessed labels are drawn grey and turn dark when the data's label arrives. |
| Inputs pinned on an ellipse, starting at the left (`Graphmodel.getGivenNode`) | `Layout.placeTerminals`, `src/graph/layout.ts` |
| Each relation drawn as subject → label node → object, so labels take part in the layout | `Layout.sync`; the label node is a body in the simulation |
| Highlighting the visible paths through a clicked found node, in red `#D2001E` | `GraphModel.updateHighlight`; colours in `src/graph/renderer.ts` |
| Four filter tabs with visible/total counts, a visibility box per row, and Show all / Hide all | `src/components/FilterTabs.tsx` |
| The units of the counts: paths for lengths, relations for link types, elements for classes and connectivity | `GraphModel.recompute` |
| A path shows only if its length, every link type on it and every class along it are shown, and the **highest** connectivity level among its found nodes is shown | `GraphModel.recompute`; tested |
| Selecting a filter row tints matching nodes or labels `#CDFFC1` | `GraphModel.focus`; `focusMatcher` in the renderer |
| The "graph is full" rule: link types and lengths first seen after the threshold start hidden | `GraphModel.autoHideAfter`; tested |
| Collapsing parallel relations under one label | The **Group parallel links** toggle |
| Accumulating searches instead of clearing | **Add to the graph** |
| The URL button | **Copy link** (`#t=…&src=…&len=…&run=1`) |
| The info box: label, URI, image, abstract | `src/components/InfoPanel.tsx`; the image larger in `PictureWindow.tsx` |
| The status pill, top right, and the error log behind it | `StatusPill.tsx`, `QueryLog.tsx` |
| Results arriving after Clear are discarded | A generation counter and `AbortController`; stale answers are dropped and in-flight requests cancelled |

## What changed, and why

- **Several sources at once.** The original had one endpoint. Here up to five endpoints and the local store are searched together, and the results are merged by IRI:
  - a path found by two sources is kept once, with both sources recorded;
  - an input chosen from one source is translated for another through `owl:sameAs` before that source is searched for it (`SearchEngine.align`). The source itself is asked first, then the source the input came from. That is how a DBpedia resource is searched in Wikidata, which holds no DBpedia IRIs: DBpedia's own `owl:sameAs` supplies the Wikidata item;
  - the source a path came from is a filter tab, and nodes carry a coloured dot per source.
- **Every direction pattern, optionally.** The original never asks for A → x ← y → B, because its patterns change direction at most once. The generator here takes a direction sequence per link, so the original's families are one subset of it (the default), and "every direction pattern" asks all 2^*n*. From three links up that is more queries: 14 against 12 at length 3, and 30 against 20 at length 4. The Middlemarch example shows why it can matter. The trail from Will Ladislaw to Stone Court runs Will → his mother → her mother ← her second husband, Bulstrode → the estate. That path changes direction twice, so the original's shapes never find it; a test in `pathQueries.test.ts` checks both modes.
- **SPARQL written for today's endpoints:**
  - an explicit projection in path order with `DISTINCT`, instead of `SELECT *`;
  - `NOT IN` lists, instead of chains of `!=`;
  - an optional allow-list of predicate namespaces. Wikidata is searched through direct claims (`wdt:`) only. Without that, statement nodes, sitelinks and metadata connect everything to everything.
- **Link types keyed by IRI.** The original keyed them by local name, so `dbo:city` and `dbp:city` shared a filter row. They are separate rows here, and a shared label is shown with its prefix.
- **Classes.** The original took the first answer to "a type of this node with no subclasses anywhere". Here a node's classes are its own types, less any type that is an ancestor of another of its types, using the subclass links fetched for those types (`mostSpecific`). A DBpedia scientist is then a Scientist, not also a Person and an Agent.
- **Connectivity while searching.** The original computed it only when the search ended. Here it is kept current as paths arrive.
- **Ignored objects.** The original's builder had the option but never applied it. **Exclude from search** on a resource adds it, and later queries filter it out.
- **No delayed drawing.** The original revealed one path every 2 s while searching, to keep the layout calm. Here paths appear as their query returns. New nodes start next to what they connect to and fade in, which keeps the calm without the wait.
- **The "graph is full" threshold** is 150 paths rather than 50, because the rendering copes with more, and it can be changed. 0 turns it off.

## How the pieces fit

```
 inputs ──► SearchEngine ──► Scheduler: one queue per source, shortest shapes first
                │                 │
                │        ┌────────┴─────────────────────────┐
                │        ▼                                  ▼
                │   local store (Web Worker)          remote endpoints (fetch)
                │   semops-wasm: load, index, SELECT  GET or form POST, no preflight,
                │                                     retries, timeout, IndexedDB cache
                │        └────────┬─────────────────────────┘
                ▼                 ▼
          rowsToPaths ──► GraphModel ──► facets and visibility ──► React panels
                │             │
                ▼             └──► Layout (d3-force + box collision) ──► canvas renderer
     labels, types, superclasses
     in VALUES batches, cached per resource
```

- **The local store** runs in a module worker (`src/sources/store.worker.ts`). The binary is instantiated by hand from a Vite `?url` asset, as turtle-editor-viewer does, because Vite cannot import the package's Wasm-as-ES-module entry. It compiles while it downloads, with `instantiateStreaming`. Files are read and decompressed inside the worker, so the page never holds the text. After each load the worker builds a search index of labels and subject IRIs for autocomplete.
  - Queries are answered one at a time, which suits this single-threaded build. The scheduler sends them one at a time too, so a cancelled search drops its queued queries.
  - A query already running in the engine cannot be interrupted: the WebAssembly build has no timeout.
- **Remote requests** (`src/sources/remote.ts`) are CORS "simple" requests: a GET with only an `Accept` header, or a POST with a form body. The browser therefore sends no `OPTIONS` preflight, which saves a round trip per query.
  - GET is used while the URL stays under 1,800 characters, because HTTP caches can keep GET answers. Longer queries are POSTed.
  - Answers with 429, 500, 502, 503 or 504, and network failures, are retried twice with backoff, honouring `Retry-After`. A timeout is retried once.
- **The scheduler** (`src/search/scheduler.ts`) has one lane per source with its own concurrency limit:
  - 6 for DBpedia;
  - 4 for Wikidata, whose query service allows five parallel queries per client;
  - 1 for the local store.
  - Same-as lookups go first, then labels, then path queries by length. A slow endpoint holds up only its own lane.
- **Enrichment** (`src/search/enrich.ts`, `SearchEngine.enrich`) gathers resources into batches of up to 80 with `VALUES`, 60 ms after they arrive. The original sent one `?s ?p ?o` query per element.
  - Labels, types and superclasses are cached per resource, not per query. Batch membership depends on the order answers arrive in, so per-query keys missed: a repeated search took 2.05 s. With per-resource keys it takes 0.15 s.
  - A resource's full description is fetched only when someone clicks it.
- **The model** (`src/model/graphModel.ts`) is a plain class outside React. A search may add paths from dozens of concurrent queries while the canvas reads positions every frame. React reads the model through `useSyncExternalStore`:
  - changes from searches are batched to one notification per frame;
  - changes the user makes notify at once, so a ticked checkbox never flickers back.
  - Visibility is recomputed in full on each change, in time linear in the size of the result: 2.5 ms for 827 paths.
- **The layout** (`src/graph/layout.ts`) is d3-force. Repulsion is Barnes–Hut, O(*n* log *n*), where SpringGraph compared every pair. Links are springs whose rest length follows the sizes of the boxes at each end. A rectangle collision force (`boxCollide.ts`) separates boxes along their axis of least overlap; d3's circle collision either overlapped wide labels at the sides or spaced them far apart vertically. That force finds neighbours through a grid, so it is linear too.
  - The canvas's animation loop ticks the simulation, once per frame, and stops when it cools. A settled graph uses no CPU.
  - The view fits itself to the result once it settles, unless the user has panned or zoomed.
- **The renderer** (`src/graph/renderer.ts`) draws everything on one canvas:
  - edges are quadratic curves through their label node, batched into one path per style;
  - arrowheads sit where the curve meets the target box;
  - anything outside the viewport is skipped;
  - when zoomed out, labels become dots and text is dropped;
  - text widths and truncations are cached.

## Limits, and what would come next

- **Local data does not survive a reload.** The local store is in memory. Keeping the loaded files in OPFS or IndexedDB and reloading them at start-up would fix it.
- **A query running in the local engine cannot be cancelled**, and very long "every direction" searches on large local graphs can run for a while. The page stays responsive because the engine is in a worker. Two fixes are possible: a cooperative deadline in the engine, which semops-wasm does not offer (only its reasoner takes a budget); or a worker that can be terminated, plus reloading.
- **Remote blank nodes** cannot be asked about again, so they keep the label "(blank node)".
- **Generic endpoints' autocomplete** uses `CONTAINS` over the label properties. That is slow on large stores; the Virtuoso option uses its full-text index. DBpedia uses Wikipedia's title search, because DBpedia's own index took 5–10 s per keystroke when measured and its Lookup service did not answer.
- **No CORS proxy is built in.** An endpoint that sends no CORS headers needs one in front of it.
- **Grouping parallel links** is all or nothing. The original expanded one group at a time.
- **Larger results.** For many thousands of resources, the next steps would be moving the layout to a worker with `OffscreenCanvas`, and WebGL drawing. Neither was needed at the sizes measured.
