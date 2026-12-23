export interface Piece {
  id: string
  title: string
  youtubeId: string
  composer?: string
}

export interface Take {
  id: string
  pieceId: string
  createdAt: number
  durationMs: number
  blob: Blob
  notes: string
}

export interface PieceNotes {
  pieceId: string
  text: string
  updatedAt: number
}

/** YouTube window for a named practice bit — piece template, shared across takes. */
export interface PracticeSection {
  id: string
  label: string
  youtubeStartSec: number
  youtubeEndSec: number
  /** Optional per-hand timings for future per-hand YouTube alignment */
  handTimings?: {
    rh?: { startSec: number; endSec: number }
    lh?: { startSec: number; endSec: number }
    both?: { startSec: number; endSec: number }
  }
}

/** Saved YouTube section template for a piece (names + YT times). Alexia times live per take. */
export interface PiecePracticeSections {
  pieceId: string
  sections: PracticeSection[]
  updatedAt: number
  /** Built-in (bundled) chunk ids deleted in this browser, so they are not shown again here. */
  removedBuiltInIds?: string[]
}

/** Alexia take windows keyed by practice section id, plus stars & stickers. */
export interface TakeSectionTimes {
  takeId: string
  /** sectionId → start/end on this take */
  bySection: Record<string, { startSec: number; endSec: number }>
  /** Stars 1–5 per section (Joe rates after listening). */
  starsBySection?: Record<string, number>
  /** Stickers on the whole take. */
  stickers?: string[]
  /** Stickers per section. */
  stickersBySection?: Record<string, string[]>
  updatedAt: number
}
