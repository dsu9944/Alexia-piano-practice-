import { findSongForPieceId } from '../data/pieces'

export type HandKey = 'lh' | 'rh' | 'both'

/** Template key for a (non-Cradle-combined) piece id, e.g. 'minuet-2-lh' -> 'minuet-2::lh'. */
export function templateKeyForPiece(pieceId: string): { key: string; songId: string; hand: HandKey } {
  const m = findSongForPieceId(pieceId)
  if (m) return { key: `${m.song.id}::${m.hand.hand}`, songId: m.song.id, hand: m.hand.hand }
  return { key: `${pieceId}::both`, songId: pieceId, hand: 'both' }
}

/** IndexedDB key for browser-saved chunks of a template (kept apart from the old templates). */
export function browserChunkKey(templateKey: string): string {
  return 'chunks::' + templateKey
}
