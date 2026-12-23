import type { PracticeSection } from '../types'

/**
 * Built-in chunk templates, bundled into the published page so they are the same on every
 * device and survive clearing the browser.
 *
 * Key: `${songId}::${hand}` (hand = lh | rh | both), e.g. 'cradle-song::lh', 'minuet-2-lh::lh',
 * 'arietta-rh::rh', 'ecossaise::both'.
 *
 * To update: in the app tap "Export templates (for GitHub)", replace this object with the
 * exported content, commit to main, rebuild and republish.
 *
 * Chunks saved in a browser are kept in that browser (IndexedDB) and shown on top of these.
 */
export const BUILT_IN_CHUNK_TEMPLATES: Record<string, PracticeSection[]> = {
  // Example:
  // 'cradle-song::lh': [
  //   { id: 'lh-line-1', label: 'Line 1', youtubeStartSec: 0, youtubeEndSec: 8 },
  // ],
}

export function builtInChunks(key: string): PracticeSection[] | null {
  const list = BUILT_IN_CHUNK_TEMPLATES[key]
  return list && list.length > 0 ? list.map((s) => ({ ...s })) : null
}
