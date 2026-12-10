import type { Force } from 'd3-force'
import type { LNode } from './layout'

/**
 * Keeps boxes from overlapping.
 *
 * d3's own collision force treats every node as a circle. A resource here is a box perhaps
 * six times wider than it is tall, so a circle either lets neighbours overlap at the sides or
 * holds them far apart above and below. This separates rectangles instead, along whichever
 * axis they overlap least, which lets labels stack closely in a column without touching.
 *
 * Neighbours are found through a uniform grid rebuilt each tick, so the cost is linear in
 * the number of boxes rather than quadratic — SpringGraph's pairwise loop is what made the
 * original slow on large results.
 */
export function forceBoxCollide(padding = 6, strength = 0.7): Force<LNode, undefined> {
  let nodes: LNode[] = []
  const CELL = 260

  const force = () => {
    const grid = new Map<number, LNode[]>()
    const cellOf = (v: number) => Math.floor(v / CELL)
    const key = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)
    for (const n of nodes) {
      const k = key(cellOf(n.x! + n.vx!), cellOf(n.y! + n.vy!))
      const list = grid.get(k)
      if (list) list.push(n)
      else grid.set(k, [n])
    }
    for (const a of nodes) {
      const ax = a.x! + a.vx!
      const ay = a.y! + a.vy!
      const cx = cellOf(ax)
      const cy = cellOf(ay)
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          const list = grid.get(key(cx + dx, cy + dy))
          if (!list) continue
          for (const b of list) {
            if (b.index! <= a.index!) continue
            const bx = b.x! + b.vx!
            const by = b.y! + b.vy!
            const ox = (a.w + b.w) / 2 + padding - Math.abs(ax - bx)
            if (ox <= 0) continue
            const oy = (a.h + b.h) / 2 + padding - Math.abs(ay - by)
            if (oy <= 0) continue
            // A pinned box does not give way; the other one moves the whole distance.
            const ma = a.fx != null ? 0 : 1
            const mb = b.fx != null ? 0 : 1
            const total = ma + mb
            if (!total) continue
            if (ox < oy) {
              const s = (ox * strength * (ax < bx || (ax === bx && a.index! < b.index!) ? -1 : 1)) / total
              a.vx! += s * mb
              b.vx! -= s * ma
            } else {
              const s = (oy * strength * (ay < by || (ay === by && a.index! < b.index!) ? -1 : 1)) / total
              a.vy! += s * mb
              b.vy! -= s * ma
            }
          }
        }
      }
    }
  }
  force.initialize = (n: LNode[]) => {
    nodes = n
  }
  return force as Force<LNode, undefined>
}
