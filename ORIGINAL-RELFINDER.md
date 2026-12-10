# How the original RelFinder worked

A review of the ActionScript source, written before rebuilding it. Everything here was read from [VisualDataWeb/RelFinder](https://github.com/VisualDataWeb/RelFinder) at commit [`529ee8e`](https://github.com/VisualDataWeb/RelFinder/tree/529ee8e161992ae5803613884bc25edaced9e6af) (25 October 2012), the last commit on `master`. It is a Flex 3 application in ActionScript 3 and MXML, licensed GPL-3.0. Links below point at that commit; `src/` paths are relative to it.

The tool is described in Heim, Hellmann, Lehmann, Lohmann and Stegemann, *RelFinder: Revealing Relationships in RDF Knowledge Bases* (SAMT 2009). Its query generation descends from the DBpedia Relationship Finder, whose PHP version is still in `src/php/`.

## 1. The shape of the application

One Flash movie. [`Main.mxml`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/Main.mxml) lays out the screen and pulls in [`Source.as`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/Source.as) as its script. The screen is:

- **A left panel** with two tabs: *between* (the input fields, then the filters, then an info box) and *examples*. A button bar on the panel header holds Settings, About, Clear, and "Get URL for current search".
- **The graph** to the right: an Adobe SpringGraph component (`lib/SpringGraph`), a force-directed layout of Flex components. Items fade in over 2 s and out over 1 s.
- **A status pill** at the top right ("Status: Idle", with a spinner). Clicking it opens the error log. Under it, a "skip delayed graph building" button appears while paths are still being revealed.

All settings come from `bin/config/Config.xml`, loaded at start-up, and the examples from `bin/config/examples.xml`. One endpoint is active at a time.

## 2. Endpoint configuration

Each `<endpoint>` in `Config.xml` has:

| Field | Used for |
|---|---|
| `endpointURI`, `dontAppendSPARQL` | The request URL. `/sparql?` is appended unless told not to. |
| `defaultGraphURI` | Sent as `default-graph-uri`. |
| `isVirtuoso` | Switches autocomplete to Virtuoso's `bif:contains` full-text index. |
| `useProxy`, `method` | Flash needed a `crossdomain.xml` on the target host; `proxy.php` stood in when there was none. POST by default. |
| `autocompleteURIs`, `autocompleteLanguage` | Label properties searched by autocomplete and shown as labels. |
| `ignoredProperties` | Predicates excluded from every path query. DBpedia's list: `rdf:type`, `skos:subject`, `dbp:wikiPageUsesTemplate`, `dbp:wordnet_type`, `dbp:wikilink`, `owl:sameAs`, `dct:subject`. |
| `abstractURIs`, `imageURIs`, `linkURIs` | What the info box shows for a selected node. |
| `maxRelationLength` | The longest relation searched for, counted in **objects between** the inputs. 2 for every shipped endpoint. |

## 3. Choosing the resources to relate

[`InputFieldBox.mxml`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/InputFieldBox.mxml) starts with two input fields. "add" appends more, and each extra field has a remove button; two is the minimum. Relationships are found between **every pair** of inputs, so three inputs give three searches.

**Autocomplete** starts once two characters are typed (line 348), after a short timer. A string starting `http://` or `https://` is taken as a URI with no lookup. Otherwise [`LookUpSPARQL.run`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/LookUpSPARQL.as#L26) sends one of two queries:

- **Virtuoso:** `?l bif:contains "…"` on the label properties, with `COUNT(?s)` over `?someobj ?p ?s` (the number of links *into* each candidate), ordered by that count. It excludes `Category:` and `List` resources and OpenCyc.
- **Anything else:** `FILTER regex(?l, '…', 'i')` on the label properties.

**Disambiguation** happens when "Find Relations" is pressed and a field has text but no chosen item ([`autoDisambiguate`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/Source.as#L646)):

1. A URI is taken as typed.
2. If a suggestion's label matches the text exactly, it is taken, provided the top suggestion has fewer than five times its link count.
3. Otherwise, if the top suggestion has more than twenty times the second's link count, the top one is taken.
4. Otherwise a pop-up (`InputSelection`) asks the user to choose. An item carrying several URIs gets a second pop-up (`InputDisambiguation`).

**Repeat searches.** If a graph is already showing, RelFinder asks "Do you want to clear all old results before searching for new relations?" Answering *No* adds the new results to the old graph, so searches can be accumulated.

## 4. Generating the queries

[`SPARQLConnection.findRelations`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLConnection.as#L62) is called from [`Source.as` line 794](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/Source.as#L794) as `findRelations(between, 10, maxRelationLength + 1, …)`. So it uses **`LIMIT 10` per query**, and with the shipped setting of 2 it searches up to **3 links**. For each pair (*i* < *j*) it calls [`SPARQLQueryBuilder.getQueries`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLQueryBuilder.as#L108), which for each distance *d* = 1 … max produces:

| Pattern | Shape (A and B are the inputs) | Queries for distance *d* |
|---|---|---|
| `connectedDirectly` | A → ?of1 → … → B | 1 |
| `connectedDirectlyInverted` | B → ?of1 → … → A | 1 |
| `connectedViaMiddle` | A → … → ?middle ← … ← B, with *a* + *b* = *d* | *d* − 1 |
| `connectedViaMiddleInverted` | A ← … ← ?middle → … → B, with *a* + *b* = *d* | *d* − 1 |

That is 2*d* queries per distance. **The direction of travel changes at most once along a path**: a shape like A → x ← y → B is never asked for. At the default depth, each pair costs 2 + 4 + 6 = **12 queries**.

Each query is `SELECT * WHERE { … FILTER(…) } LIMIT 10`, with newlines and double spaces stripped ([`completeQuery`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLQueryBuilder.as#L62)). Variables are named `?pf1…` and `?of1…` from the first input, `?ps1…` and `?os1…` from the second, and `?middle`. [`generateFilter`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLQueryBuilder.as#L267) writes one long `&&` chain:

- `?p != <ignored>` for every predicate variable and every ignored property;
- `!isLiteral(?o)` for every object variable, so the meeting point cannot be a shared literal such as a year;
- with `avoidCycles = 2` (hard-coded at [line 68](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLConnection.as#L68)): no intermediate object may be either input, and no two intermediates may be equal.

Two oddities in the code:

- The "ignored objects" filter is never applied. `findRelations` always passes an empty list, and the guard in `generateFilter` checks `ignoredProperties` where it means `ignoredObjects`.
- No prefixes are used. Every IRI is written in full in angle brackets, because the prefix code broke on special characters (a German comment says so).

## 5. Sending them

[`executeSparqlQuery`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLConnection.as#L92) builds a `SPARQLService` (a Flex `HTTPService`) per query and posts `query`, `format=XML` and `default-graph-uri` as a form. **Every query of a search is sent at once.** How many run in parallel is left to the Flash Player and the browser, and nothing puts short paths first.

Each service records when it was sent. [`handleSPARQLResultEvent`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLResultParser.as#L54) discards any answer sent before the last Clear, so a slow reply cannot land in a new search. Results are SPARQL XML. There is no caching.

## 6. Turning rows into a graph

[`SPARQLResultParser.parse`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLResultParser.as#L83) sorts the variables into path order (`pf1, of1, pf2, … middle … os2, ps2, os1, ps1`) and walks each row from A to B:

- **Elements** are created on first sight, labelled from the URI: the last path segment, unescaped, with `_` turned into spaces ([`getLabelFromURI`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLResultParser.as#L225)).
- **Relations** are (subject, predicate, object), turned round to the true RDF direction from the pattern type and which half of the path the step is on ([`getRelation`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/connection/SPARQLResultParser.as#L230)). The predicate becomes **its own element per relation**, with id `subject + predicateLabel + object`. That is what puts the edge label in a box of its own in the middle of each link.
- **Paths** are identified by joining their relation ids, so the same path found by two queries is kept once.
- The inputs become **given nodes**. [`getGivenNode`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L573) places them on an ellipse: semi-axes are half the canvas width less 120 and half its height less 60, and angles start at 180°. Two inputs therefore sit left and right; more sit round a ring. They are pinned there.

## 7. Drawing

Each relation is drawn as two links in SpringGraph: subject → relation node → object ([`addRelationToGraph`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L646)). The relation node is a small label, 9 pt grey `#3f3f3f`, at most 70 px wide, so the layout spaces labels apart as well as nodes. [`DirectedEdge`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/DirectedEdge.as) draws a straight grey `#cccccc` 1 px line with an open arrowhead at its midpoint.

Nodes are 120 × 25 rounded boxes (radius 8):

- given nodes have a 12 pt label;
- found nodes are `#f8f8f8` with a `#cccccc` border and a pin button;
- the selected node's border takes the theme colour;
- a node on a highlighted path has a red `#D2001E` border.

**Paths are revealed slowly on purpose** ([`startDrawing`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L722), [`set delayedDrawing`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L177)). Parsed paths go into a queue, and a timer draws **one path every 2 s** while the search runs. When the search ends, or "skip delayed graph building" is pressed, the interval drops to 100 ms. This keeps the layout calm and lets the viewer watch the structure grow. It also means 60 paths take two minutes to appear.

**The layout** is SpringGraph's port of TouchGraph ([`ForceDirectedLayout.as`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/lib/SpringGraph/com/adobe/flex/extras/controls/forcelayout/ForceDirectedLayout.as)):

- **Springs** on every link, scaled by a rigidity of 0.25.
- **Repulsion between every pair of nodes** within 600 px ([`forEachNodePair`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/lib/SpringGraph/com/adobe/flex/extras/controls/forcelayout/ForceDirectedLayout.as#L334)), with a repulsion factor of 0.5 set in `Main.mxml`.
- **A damper** that winds the motion down until the fastest node moves less than 0.01, at which point ticking stops.
- **Five relaxation passes per tick.**

The pairwise repulsion is O(*n*²) per pass. Counting a node for every relation label, that is what made large results slow.

## 8. Labels, classes and the info box

Labels from URIs are only a first guess. Every element runs [`loadInfos`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/Element.as#L363) as soon as it is created:

```sparql
SELECT ?property ?hasValue WHERE { <uri> ?property ?hasValue }
```

That is **one query per element**, returning every triple about it. Labels in each language, the abstract, the image and the web links are then picked out of the result in ActionScript. The info box shows the label, a link to the URI, the image and the abstract in the selected language.

Every *found* node (not the inputs) also runs [`loadClass`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/Element.as#L516):

```sparql
SELECT ?class WHERE {
  <uri> a ?class .
  OPTIONAL { ?subClass rdfs:subClassOf ?class } FILTER (!bound(?subClass))
  FILTER (?class != <http://dbpedia.org/ontology/Resource>) }
```

That means "a type of this node that has no subclasses anywhere". **The first answer becomes the node's single class** (its "concept"). Class labels are shortened with a fixed list of prefixes (`db:`, `yago:`, `cyc:`, `foaf:`, `umb:`, `rdfs:`).

## 9. The filters

Four tabs sit under the inputs: **length**, **class**, **link** and **connectivity**. Each is a sortable grid with three columns:

- the item;
- *num*, shown as visible/total;
- *vi*, a visibility checkbox.

Each tab has a "Hide all / Show all" button. A summary line shows "relations: (visible/all)".

| Tab | One row per | Notes |
|---|---|---|
| length | path length | Headed "number of objects", i.e. links − 1. |
| class | class (concept) | The single class of §8. |
| link | link type | Keyed by the predicate's **label**, not its URI ([`getRelType`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L313)), so `foaf:name` and `dbp:name` share a row. |
| connectivity | connectivity level | A found node's level is the number of distinct inputs its paths connect it to ([`computeConnectivityLevel`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/Element.as#L615)). It is computed only when the search finishes. |

**When a path is visible** ([`Path.checkVisibility`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/Path.as#L206)). A path shows only if:

- its length is visible;
- every relation's link type is visible;
- the class of every subject and object on it is visible;
- once the search has finished, the **highest** connectivity level among its found nodes is visible. A path holding a level-4 node is hidden when level 4 is hidden, even if its other nodes are level 3. A comment in the code defends this as correct.

A relation is visible when any of its paths is, and a node when any of its relations is. Hidden things are removed from the SpringGraph and fade out. Showing them again sends them back through the drawing queue.

**The "graph is full" rule.** Once more than **50 paths** exist ([`graphIsFullValue`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/model/Graphmodel.as#L41)), every link type and path length seen *for the first time* starts hidden. The user then opts in to the rest, which is how RelFinder kept large results readable.

**Selecting a row in a grid highlights**: matching nodes or relation labels turn pale green, `#CDFFC1`, and rows use the same green with `#E3FFD6` on hover. Selecting a link type, class, length or level clears the selection in the other three grids.

## 10. Interacting with the graph

- **Click a found node** ([`set selectedElement`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/Source.as#L355)). It becomes the selection and its class is selected in the class grid. Every visible path through it is highlighted: lines turn red `#D2001E` at 2 px, otherwise `#cccccc` at 1 px ([`Path.isHighlighted`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/Path.as#L180)). Clicking it again clears the highlight.
- **Drag** moves a node. The pin button on a found node fixes or frees it. Given nodes are always pinned and glide to new places on the ellipse when inputs are added.
- **Parallel relations.** When two relations join the same pair of nodes, in either direction, the later one is registered as a "leaf" under the first ([`connectParallelRelationNodes`](https://github.com/VisualDataWeb/RelFinder/blob/529ee8e161992ae5803613884bc25edaced9e6af/src/graphElements/controller/GraphController.as#L110)). The first relation's label then shows a counter, and clicking it expands or collapses the group.
- **The URL button** copies a link holding the endpoint's id and each input as Base64 of `label|uri`, so a search can be shared and replayed.
- **Expert settings** let the user:
  - edit, create, save and load endpoint configurations;
  - set the proxy;
  - open a raw SPARQL query tool.
- **Status and errors.** `StatusModel` counts outstanding searches and lookups. The pill shows one of: *Searching for relations*, *Searching for resources*, *Building graph*, *No Relation found*, *Idle*, or *Database not available*. Failures go to an error log.

## 11. What limits it, and what a rebuild should change

| Original behaviour | Consequence | Rebuild |
|---|---|---|
| Flash, `crossdomain.xml`, PHP proxy | Does not run in any current browser | Plain `fetch`, which needs CORS; DBpedia and Wikidata both send `Access-Control-Allow-Origin` (checked November 2026). |
| One endpoint at a time | Cannot relate DBpedia to Wikidata, or public data to your own | Up to five remote endpoints plus a local store, searched together and merged by IRI, with `owl:sameAs` bridging the inputs. |
| Every query sent at once | Long, slow queries compete with short ones | A queue per endpoint with a concurrency limit, shortest paths first, cancellable. |
| Direction changes at most once | A → x ← y → B is never found | Kept as the default; an "all directions" option asks all 2^*n* shapes. |
| `LIMIT 10`, depth fixed in the config file | Different questions want different depths | Both are controls on the screen. |
| One `?s ?p ?o` query per element for labels; one more per node for its class | Hundreds of small requests per search | Labels and classes fetched in batches with `VALUES`; full details only for the node you click. |
| Class = a type with no subclasses anywhere; first answer wins | The class depends on result order | The most specific of the node's own types, using `rdfs:subClassOf` among them. |
| Link types merged by local name | Different predicates share a filter row | Keyed by IRI, labelled with `rdfs:label` where the endpoint has one. |
| One path drawn every 2 s | The viewer waits | Paths appear as their query returns, and new nodes fade in next to their neighbours so the layout stays calm. |
| O(*n*²) layout in Flex components | Slows sharply past a few hundred items | Barnes–Hut force layout (`d3-force`, O(*n* log *n*)) drawn on a single canvas, stopping when it settles. |
| No cache | The same search costs the same every time | Answers cached in memory and IndexedDB, keyed by endpoint and exact query text. |
| Connectivity known only at the end | The filter is empty while searching | Kept up to date as each path arrives. |
| Ignored objects never applied | — | Applied: nodes you exclude are filtered out of later queries. |

The parts worth keeping exactly are the ones that make RelFinder what it is:

- every pair of inputs searched;
- each path shape a separate query, so short answers arrive first;
- `!isLiteral` and cycle avoidance;
- inputs pinned round an ellipse;
- the relation label as its own node in the layout;
- the four filter tabs, with their visible/total counts, show-all and hide-all, and the "highest connectivity" rule;
- highlighting the paths through a clicked node;
- the "graph is full" rule;
- accumulating searches;
- a shareable URL.
