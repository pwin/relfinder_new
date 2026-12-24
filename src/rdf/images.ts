/**
 * Pictures of resources: the addresses to fetch them at, and the page about each.
 *
 * Wikimedia Commons' Special:FilePath addresses, which Wikidata (P18) and DBpedia
 * (foaf:depiction) give, can ask Commons for a copy scaled to a width. Any other address
 * is used as it is.
 */
const FILE_PATH = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^?#]+)/i

/**
 * The address to fetch a picture at, about `width` pixels wide where the server can scale it.
 * A width already in the address is replaced, so a link that asks for one size is never sent
 * with two.
 */
export function pictureUrl(iri: string, width: number): string {
  const m = FILE_PATH.exec(iri)
  if (!m) return iri
  return `https://commons.wikimedia.org/wiki/Special:FilePath/${m[1]}?width=${Math.max(1, Math.round(width))}`
}

/** The page about a picture, where there is one: its Commons file page, with the author and licence. */
export function picturePage(iri: string): string | undefined {
  const m = FILE_PATH.exec(iri)
  return m ? `https://commons.wikimedia.org/wiki/File:${m[1]}` : undefined
}

/**
 * A width to ask for, in device pixels, for a picture shown `cssWidth` pixels wide: rounded up to
 * a step, so resizing the panel a little doesn't fetch it again, and never above `max`.
 */
export function pictureWidth(cssWidth: number, pixelRatio = 1, max = 2560, step = 160): number {
  const want = Math.max(step, cssWidth * (pixelRatio || 1))
  return Math.min(max, Math.ceil(want / step) * step)
}
