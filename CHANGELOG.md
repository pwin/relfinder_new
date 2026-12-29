# Changelog

## 0.4.5 — 29 December 2026

- **SemOps System 0.37.2.** The local store moves from 0.37.0 to 0.37.2, with the Turtle Editor Viewer and Kinfold. 0.37.1 fixes aggregates and `DISTINCT ?p` under `FROM`, which RelFinder's queries do not use, and 0.37.2 changes only a quality check; the three examples find the same paths as on 0.37.0.

## 0.4.4 — 29 December 2026

- **SemOps System 0.37.0.** The local store moves from 0.35.0 to 0.37.0, with the Turtle Editor Viewer and Kinfold. 0.36.0 adds OWL 2 reasoning and changes how Turtle with a triple term is written, and 0.37.0 adds a query's algebra in SSE; nothing RelFinder uses changes, and the three examples find the same paths as on 0.35.0.

## 0.4.3 — 24 December 2026

- **Pictures stay in view.** A selected resource's picture used to sit below its details, at the foot of the scrolling panel, so it was often out of sight. It now has a place of its own at the bottom of the side panel, below the scrolling part: as wide as the panel, at most a third of the window's height, with the resource's name.
- **Click a picture to see it larger,** in a window over the page that takes the focus and closes when it loses it: a click anywhere else, or **Esc**, which leaves the selection as it was. For a Wikimedia Commons picture it links to the file's page, with the author and licence.
- **Commons pictures are fetched at the size they are shown.** A link that already asked for a width (as the world-history data's do) used to be sent with two, and Commons then sent a larger copy than needed; the width is now replaced, and chosen for the panel or the window and the screen's pixel density (`src/rdf/images.ts`, with tests).

## 0.4.2 — 24 December 2026

- **A world-history example.** *Gandhi, Nehru, Jinnah and the Partition of India* searches the knowledge graph of the events the *Empire: World History* podcast discusses, with the people in them, their families and places, from Wikidata. Like the Bookshop Trail, it fetches its data from GitHub (pwin/worldHistory, 60,610 triples) and searches it in the browser. Within three links it finds 14 paths: through the episodes that discuss them, the podcast's view that Direct Action Day led to Partition, and where they were born. `?example=world-history` runs it, and a test runs the same search on a sibling checkout of the data.

## 0.4.1 — 15 December 2026

- **SemOps System 0.35.0.** The local store moves from 0.34.2 to 0.35.0, with the Turtle Editor Viewer and Kinfold. The release adds GeoSPARQL's last function and widens its set operations; nothing RelFinder uses changes, and both examples find the same paths as on 0.34.2.

## 0.4.0 — 10 December 2026

- **SemOps System.** The local store is HOLOS from SemOps System 0.34.2 (`semops-wasm`), in place of `holos-wasm` 0.26.1: HOLOS moved into SemOps System, and is released there now. It is the engine the Turtle Editor Viewer and Kinfold run. RelFinder uses the same parts of it as before (loading a file, `SELECT`, the store's size), and every format it loads is still read, `n3` included.
- **The engine's own TypeScript types.** SELECT rows are typed by the package's declarations, so `sources/holosRows.ts` no longer declares its own term shape.
- **A larger download.** The engine is 7.1 MB, from 4.8 MB, because one module now carries all of SemOps System: the SHACL engine, the reasoner and the RDF parsers beside HOLOS. It still loads in a worker, once per visit.

## 0.3.0 — 8 November 2026

- **Ego networks.** Giving the same input twice is no longer an error: it shows that node's ego network. That is everything the node is the subject of (resources, and values in the chosen language), plus the links among those neighbours and from them back to the node. Other inputs are searched as before, so X, X, Y gives X's ego network and the paths between X and Y. The node's own name is not repeated as a separate box.
- **Double-click** a node in the picture to add its ego network to the current graph; the info panel's *Show its neighbours* does the same. Releasing a pinned node, which double-click used to do, is now **P** or **Re-layout**.
- **Ego networks are filtered like everything else.** They have their own row on the Length tab. Their neighbours obey the class, link, source and hidden-node filters. Things reached only from a double-clicked found node count under connectivity *no input*.
- **Values** (dates, numbers, yes/no) are drawn as pale, dashed boxes.
- **Neighbours in an ego network** (Search settings, default 100 per source) caps how many are fetched. Links accept `ego=<iri>` and `egolimit=`, and a repeated `t=` works too.
- A single input sits in the middle of the picture.

## 0.2.0 — 8 November 2026

- **Links that set up a search.** The address can load RDF into the local store (`?data=<url>`, or `?dot=<url>` as in the Turtle Editor Viewer), name the inputs (`t=`), add endpoints (`endpoint=`), and set the path length, path shapes, results per query and link types to ignore. A search runs at once when two or more inputs are given. The full list is in `src/links.ts` and the guide.
- **A GitHub page address for a file** is turned into its raw address, in links and in *Load URL* alike.
- **Copy link** now writes a self-contained query string, naming the endpoints and data files by address, so it works in a browser that has never been set up. Older `#t=…` links still work.
- **The Bookshop Trail example** loads the dataset shared by the Semantechs SPARQL, SHACL and Ontology courses from its GitHub repository.
- **Never follow** in Search settings lists link types left out of every search. A link's `ignore=`, an example, and *exclude* on the Link tab all add to it.
- **Inputs given only by IRI** take their real names from the data.
- **The Semantechs emblem** links to semantechs.co.uk. A **?** button opens the guide, which credits the original RelFinder's authors.
- **The Glenbeag example** is replaced by *Middlemarch*.

## 0.1.0 — 8 November 2026

First version: a rebuild of RelFinder for current browsers, searching up to five SPARQL endpoints and a local HOLOS store compiled to WebAssembly.
