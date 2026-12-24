import type { SearchSettings, Terminal } from '@/search/engine'

/**
 * Ready-made searches. Two are the original's own demonstrations from its examples.xml
 * (Einstein and Gödel; three German car makers), so the rebuild can be compared with it.
 */
export interface Example {
  id: string
  title: string
  note: string
  /** Sources to switch on; all others are switched off for the example. */
  sources: string[]
  terminals: Terminal[]
  settings?: Partial<SearchSettings>
  /** Loaded into the local store first. */
  data?: string
}

const MM = 'https://example.org/middlemarch/'
const BT = 'https://example.org/bookshop-trail/'

/** The SPARQL course's dataset, fetched from GitHub when the example runs. */
export const BOOKSHOP_TRAIL_DATA = 'https://raw.githubusercontent.com/pwin/SPARQL_Course/main/data/bookshop-trail-1.1.ttl'
/** The Empire: World History knowledge graph's RelFinder export, fetched from GitHub when the example runs. */
export const WORLD_HISTORY_DATA = 'https://raw.githubusercontent.com/pwin/worldHistory/main/exports/relfinder-graph.nt'
const WH = 'https://example.org/worldhistory/id/'
const DBR = 'http://dbpedia.org/resource/'
const WD = 'http://www.wikidata.org/entity/'

export const EXAMPLES: Example[] = [
  {
    id: 'middlemarch',
    title: 'Who owns Stone Court? (Middlemarch, local store)',
    note:
      'Land, two wills and a banker’s past in George Eliot’s novel. Every direction pattern is on, because the money ' +
      'trail doubles back on itself. Runs entirely in the browser.',
    sources: ['local'],
    data: 'examples/middlemarch.ttl',
    terminals: [
      { iri: MM + 'WillLadislaw', label: 'Will Ladislaw', sourceId: 'local' },
      { iri: MM + 'MaryGarth', label: 'Mary Garth', sourceId: 'local' },
      { iri: MM + 'StoneCourt', label: 'Stone Court', sourceId: 'local' },
    ],
    settings: { maxLength: 4, mode: 'all' },
  },
  {
    id: 'bookshop-trail',
    title: 'The Bookshop Trail (SPARQL course data, from GitHub)',
    note:
      'Two authors and a bookshop in the invented Bookshop Trail that the Semantechs SPARQL, SHACL and Ontology courses ' +
      'share. The data is fetched from the course repository and searched in the browser.',
    sources: ['local'],
    data: BOOKSHOP_TRAIL_DATA,
    terminals: [
      { iri: BT + 'author-ines-calloway', label: 'Ines Calloway', sourceId: 'local' },
      { iri: BT + 'author-agnes-varden', label: 'Agnes Varden', sourceId: 'local' },
      { iri: BT + 'shop-ex-libris', label: 'Ex Libris', sourceId: 'local' },
    ],
    // Geometry nodes, vocabulary schemes and links to real places join everything to
    // everything; leaving them out keeps the picture about books, shops and people.
    settings: {
      maxLength: 3,
      mode: 'relfinder',
      ignoredLinks: [
        'http://www.opengis.net/ont/geosparql#hasGeometry',
        'http://www.opengis.net/ont/geosparql#hasDefaultGeometry',
        'http://www.w3.org/2004/02/skos/core#inScheme',
        'http://www.w3.org/2002/07/owl#sameAs',
      ],
    },
  },
  {
    id: 'world-history',
    title: 'Gandhi, Nehru, Jinnah and the Partition of India (world history, from GitHub)',
    note:
      'A knowledge graph of the events the Empire: World History podcast discusses, with the people in them and their ' +
      'families and places, from Wikidata. The paths run through the episodes that discuss them, a cause the podcast ' +
      'gives (Direct Action Day led to Partition), and where they were born and died. The 60,000 triples are fetched ' +
      'from the project’s repository and searched in the browser.',
    sources: ['local'],
    data: WORLD_HISTORY_DATA,
    terminals: [
      { iri: WH + 'Mahatma_Gandhi', label: 'Mahatma Gandhi', sourceId: 'local' },
      { iri: WH + 'Jawaharlal_Nehru', label: 'Jawaharlal Nehru', sourceId: 'local' },
      { iri: WH + 'Muhammad_Ali_Jinnah', label: 'Muhammad Ali Jinnah', sourceId: 'local' },
      { iri: WH + 'Partition_of_India', label: 'Partition of India', sourceId: 'local' },
    ],
    settings: { maxLength: 3, mode: 'relfinder' },
  },
  {
    id: 'einstein-goedel',
    title: 'Albert Einstein and Kurt Gödel (DBpedia)',
    note: 'The original RelFinder’s first example.',
    sources: ['dbpedia'],
    terminals: [
      { iri: DBR + 'Albert_Einstein', label: 'Albert Einstein', sourceId: 'dbpedia' },
      { iri: DBR + 'Kurt_Gödel', label: 'Kurt Gödel', sourceId: 'dbpedia' },
    ],
    settings: { maxLength: 3 },
  },
  {
    id: 'einstein-goedel-both',
    title: 'Einstein and Gödel in DBpedia and Wikidata together',
    note: 'The inputs come from DBpedia; Wikidata is searched for their owl:sameAs equivalents and the results merged.',
    sources: ['dbpedia', 'wikidata'],
    terminals: [
      { iri: DBR + 'Albert_Einstein', label: 'Albert Einstein', sourceId: 'dbpedia' },
      { iri: DBR + 'Kurt_Gödel', label: 'Kurt Gödel', sourceId: 'dbpedia' },
    ],
    settings: { maxLength: 2 },
  },
  {
    id: 'car-makers',
    title: 'BMW, Porsche and Volkswagen (DBpedia)',
    note: 'Three inputs, so three pairs are searched and the connectivity filter has something to show.',
    sources: ['dbpedia'],
    terminals: [
      { iri: DBR + 'BMW', label: 'BMW', sourceId: 'dbpedia' },
      { iri: DBR + 'Porsche', label: 'Porsche', sourceId: 'dbpedia' },
      { iri: DBR + 'Volkswagen', label: 'Volkswagen', sourceId: 'dbpedia' },
    ],
    settings: { maxLength: 2 },
  },
  {
    id: 'wikidata-scientists',
    title: 'Marie Curie and Albert Einstein (Wikidata)',
    note: 'Direct claims only (wdt:), labels from Wikidata.',
    sources: ['wikidata'],
    terminals: [
      { iri: WD + 'Q7186', label: 'Marie Curie', sourceId: 'wikidata' },
      { iri: WD + 'Q937', label: 'Albert Einstein', sourceId: 'wikidata' },
    ],
    settings: { maxLength: 2 },
  },
]
