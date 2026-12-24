# RelFinder, rebuilt on HOLOS and WebAssembly

Pick two or more resources, choose how many links may lie between them, and see every path that connects them as a graph you can filter. It is a rebuild of [RelFinder](https://github.com/VisualDataWeb/RelFinder) (Flash, 2009–2012) as a Vite and React app. The changes:

- **One SPARQL engine.** Local data is searched by HOLOS, the triplestore and SPARQL engine in [SemOps System](https://github.com/pwin/SemopsSystem), through its WebAssembly build [semops-wasm](https://www.npmjs.com/package/semops-wasm). It is the same engine the Turtle Editor Viewer and Kinfold run. Comunica is not used.
- **Several sources at once.** Up to five SPARQL endpoints and the local store are searched together, and the results are merged into one graph.
- **The original's interaction.** It keeps RelFinder's filters for length, class, link type and connectivity, and adds filters for source and for individual nodes. Every edge label is its own box in the layout. The inputs are pinned round an ellipse.
- **The editor's look.** It uses turtle-editor-viewer's palette and header.

Further reading:

- [ORIGINAL-RELFINDER.md](ORIGINAL-RELFINDER.md) reviews how the ActionScript original worked.
- [DESIGN.md](DESIGN.md) explains how this version replicates it and where it departs.

## Run it

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 39 tests; path queries run against the real engine via semops-wasm-node
npm run build      # dist/, servable from any static host or sub-folder
npm run preview    # serve dist/ on http://localhost:4173
npm run site       # build, then copy dist/ into ../../semantechs/relfinder for the website
```

On the Semantechs site the app lives at `/relfinder/`, beside `/turtle-editor-viewer/`. The home page's Tools section links to it and to its guide. `npm run site` replaces the contents of `semantechs/relfinder/` with the new build. It refuses any target that is not a folder called `relfinder` in a site root. Publishing the site itself is unchanged.

Node 22.12 or later. On this machine, Node is not on `PATH`; use `~/.nvm/versions/node/v22.21.1/bin`. `.npmrc` sets `legacy-peer-deps`, because npm 10.9's resolver otherwise fails on the Vite, Vitest and plugin-react peer set with "Cannot read properties of null (reading 'edgesOut')".

## Using it

The full guide for users is [public/user-guide.html](public/user-guide.html). The **?** button in the app's header opens it, as in turtle-editor-viewer. It also credits the original RelFinder's authors and lists their papers. The Semantechs emblem links to https://semantechs.co.uk, opening in a new tab so that a graph in progress is not lost.

- **Inputs.** Type a name and pick a suggestion. Suggestions come from every enabled source at once, each marked with its source's colour. You can also paste an IRI or a prefixed name such as `dbr:Berlin` or `wd:Q42`. Add up to ten inputs: every pair is searched.
- **Maximum links between inputs.** The slider. The line below it says how many queries the search will send.
- **Search settings:**
  - path shapes: the original's patterns, where the direction changes at most once, or every direction pattern;
  - results per query;
  - cycle avoidance;
  - whether paths may meet at a shared literal;
  - the "graph is full" threshold;
  - the most neighbours in an ego network;
  - link types never followed, and resources excluded from searches.
- **The same input twice** shows its ego network: everything it is the subject of, and the links among those neighbours and back to it. Other inputs are searched as usual alongside it.
- **Add to the graph.** Keeps the current results and adds the new ones, as the original did when you declined to clear.
- **Filters.** Five tabs: Length, Class, Link, Connectivity and Source. In each row:
  - the checkbox shows or hides it;
  - clicking the row tints the matching items green;
  - *only* shows just that row;
  - on the Link tab, *exclude* also leaves the link type out of future searches.
- **The graph:**
  - click a resource to highlight the paths through it in red and show its details. Its picture, where the data gives one (`foaf:depiction`, `dbo:thumbnail`, `schema:image` or Wikidata's P18), stays in view at the bottom of the side panel, scaled to fit. Click it to see it larger, in a window that closes when it loses focus: a click anywhere else, or **Esc**. Wikimedia Commons pictures are fetched at about the size they are shown;
  - double-click a node to add its ego network: everything it links to, and the links among those;
  - drag a node to pin it, and press **P** (or **Re-layout**) to release it;
  - scroll to zoom, and drag the background to pan;
  - keys: **F** fits the graph to the window, **Esc** clears the selection, **Delete** or **H** hides the selected resource, **P** pins or unpins it.
  - The toolbar's **Group parallel links** shows one label per pair of resources, as the original's aggregation did. **PNG** and **Triples** export the picture, or the visible triples as N-Triples.
- **Sources tab:**
  - **The local store.** Load files by picking or dropping them, from a URL, or by pasting. It accepts Turtle, N-Triples, N-Quads, TriG, RDF/XML and N3, gzipped or not.
  - **Endpoints.** Up to five, each with:
    - a preset: DBpedia, Wikidata or any SPARQL endpoint;
    - a colour;
    - a connection test;
    - its own settings: method, parallel requests, timeout, label language, autocomplete, ignored link types, namespaces, and the type and subclass properties.
- **Copy link.** Copies a URL that repeats the search, like the original's URL button. The URL is self-contained: it names the endpoints and any data loaded from a web address. Add `?debug` to the page address to get the engine on the console as `relfinder`.
- **Links you write yourself.** The address can set up a search (`src/links.ts`; also section 7 of the guide):

  | Parameter | Does |
  |---|---|
  | `data=<url>` | Loads an RDF file into the local store. Repeatable. Also accepted as `dot=`, as in the Turtle Editor Viewer, or `ttl=`, `rdf=`, `file=`. A GitHub page address becomes the raw file's address. |
  | `format=` | The file format, when the file name doesn't say: `turtle`, `ntriples`, `nquads`, `trig`, `rdfxml` or `n3`. |
  | `t=<iri>[~name[~source]]` | An input. Repeatable. Prefixed names such as `dbr:` and `mm:` work. Without a name, the data supplies one. |
  | `endpoint=<url>[~name]` | An endpoint to search. Repeatable, up to five. DBpedia and Wikidata get their presets. |
  | `src=<id>,<id>` | Sources already set up in this browser to switch on. |
  | `len=`, `mode=relfinder\|all`, `limit=` | The most links between inputs, the path shapes, and results per query. |
  | `ignore=<iri>` | A link type never to follow. Repeatable. |
  | `ego=<iri>`, `egolimit=` | That node's ego network, which is the same as giving it twice with `t=`, and the most neighbours to fetch. |
  | `run=0` | Set up without searching. With two or more inputs, the search otherwise runs at once. |
  | `example=<id>` | `middlemarch`, `bookshop-trail`, `world-history`, `einstein-goedel`, `einstein-goedel-both`, `car-makers` or `wikidata-scientists`. |

  A link that names data or endpoints searches only those. For example, this loads the SPARQL course's graph from GitHub and relates two authors and a bookshop:

  `/relfinder/?data=https://raw.githubusercontent.com/pwin/SPARQL_Course/main/data/bookshop-trail-1.1.ttl&t=https://example.org/bookshop-trail/author-rhona-blackwood&t=https://example.org/bookshop-trail/author-iolo-vaughan&t=https://example.org/bookshop-trail/shop-inkwell&len=4&mode=all`
- **Examples.** Seven are included:
  - "Who owns Stone Court?": a land-ownership question from George Eliot's *Middlemarch*, run entirely in the browser;
  - the Bookshop Trail: the knowledge graph shared by the Semantechs SPARQL, SHACL and Ontology courses, fetched from [github.com/pwin/SPARQL_Course](https://github.com/pwin/SPARQL_Course) and searched in the browser;
  - world history: Gandhi, Nehru, Jinnah and the Partition of India in the knowledge graph of the events the *Empire: World History* podcast discusses, fetched from [github.com/pwin/worldHistory](https://github.com/pwin/worldHistory) (60,000 triples) and searched in the browser. The paths run through the episodes, a cause the podcast gives, and places of birth and death;
  - two of the original's own demonstrations, Einstein and Gödel, and BMW, Porsche and Volkswagen, on DBpedia;
  - Einstein and Gödel across DBpedia and Wikidata together;
  - Curie and Einstein on Wikidata.

Endpoints are queried straight from the page, so they must allow cross-origin requests. DBpedia and Wikidata do (checked 8 November 2026). For endpoints that don't, a reverse proxy in front of them is the fix. Nothing in the app needs to change.

## How fast it is

All figures were measured on 8 November 2026 (the world-history row on 24 December) in headless Edge on this machine, using the production build. Headless Edge draws in software, so a normal browser draws faster.

| Case | Result |
|---|---|
| Middlemarch example, local store: 3 inputs, up to 4 links, every direction pattern | 90 path queries plus labels and classes in 0.2 s; 42 paths |
| World-history example, local store: 60,610 triples fetched from GitHub, 4 inputs, up to 3 links | 72 path queries in 0.24 s; 14 paths; 2.2 s from opening the page to the finished picture, download included |
| Synthetic graph, local store, 64,000 triples | Loaded and indexed in 0.38 s; 42 path queries in 71 ms of engine time |
| Synthetic graph, local store, 304,000 triples | Loaded in 1.1 s; 42 path queries in 217 ms; 827 paths, 291 resources, 1,068 links |
| Drawing that 304,000-triple result | 4.9 ms of physics and 3.1 ms of drawing per frame on average; hiding a link type 2.5 ms; nothing runs once the layout settles |
| DBpedia, Einstein and Gödel, up to 3 links (12 queries) | 13.6 s, 28.7 s and 102 s on three runs; single queries took anything from 0.7 s to over 30 s (the 102 s run had two time out) |
| DBpedia and Wikidata together, Einstein and Gödel, up to 2 links | 5.4 s to 27.6 s cold; **0.15 s** after a reload, from the cache |
| Wikidata, Curie and Einstein, up to 2 links | 5.8 s; 38 paths |

The engine is fast enough that, on remote sources, the time is almost all the endpoint's. The design spends its effort there:

- shortest shapes are sent first;
- each source has its own queue and limit, so one slow endpoint delays nothing else;
- requests need no CORS preflight;
- labels and classes are fetched in batches;
- answers are cached;
- transient failures are retried.

The 4.8 MB WebAssembly binary (1.6 MB gzipped) is fetched only when something is loaded into the local store. A search against endpoints alone never downloads it.

## Files

| Path | What it does |
|---|---|
| `src/search/pathQueries.ts` | The path shapes and the SPARQL for each, generalising the original's query builder |
| `src/search/engine.ts` | Runs a search: aligns inputs through `owl:sameAs`, queues path queries, batches labels and classes |
| `src/search/scheduler.ts` | A queue per source with a concurrency limit, in priority order, cancellable |
| `src/search/enrich.ts` | The queries for labels, types and superclasses, and the choice of most specific class |
| `src/model/graphModel.ts` | Paths, resources, links and the facets, with the original's visibility rules |
| `src/sources/store.worker.ts` | HOLOS (semops-wasm) in a Web Worker: loading, the search index and SELECT |
| `src/sources/remote.ts`, `cache.ts`, `lookup.ts` | Endpoint requests with retries, the IndexedDB cache, and autocomplete |
| `src/graph/layout.ts`, `boxCollide.ts`, `renderer.ts`, `GraphCanvas.tsx` | Force layout, rectangle collision, canvas drawing and interaction |
| `src/components/` | Inputs, filters, info panel, the picture window, sources, query log, status |
| `src/rdf/images.ts` | Picture addresses: Commons copies scaled to a width, and each picture's Commons page |
| `public/user-guide.html` | The how-to guide, with credits and references for the original RelFinder |
| `scripts/publish-to-site.mjs` | Copies the build into the Semantechs website checkout |
| `public/examples/middlemarch.ttl` | The example data: Stone Court, its owners and the money behind them, from *Middlemarch* |
