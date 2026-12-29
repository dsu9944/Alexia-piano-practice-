import type { Piece } from '../types'

export type HandType = 'lh' | 'rh' | 'both'

export interface SongHand {
  hand: HandType
  label: string
  pieceId: string
}

export interface Song {
  id: string
  title: string
  composer?: string
  hands: SongHand[]
}

export const PIECES: Piece[] = [
  // Before Minuet 2: single entry (both-hands video), original ids — restores saved templates.
  { id: 'ecossaise', title: 'Écossaise', youtubeId: 'pcMeWgQonHg', composer: 'Beethoven' },
  // Hands-separate videos for the early pieces (added 30 Dec 2026). The plain ids above stay the Both Hands entries.
  { id: 'ecossaise-lh', title: 'Écossaise — Left Hand', youtubeId: 'aCVKmqMnWNk', composer: 'Beethoven' },
  { id: 'ecossaise-rh', title: 'Écossaise — Right Hand', youtubeId: 'aA2G9yMqwtY', composer: 'Beethoven' },
  { id: 'short-story', title: 'A Short Story', youtubeId: 'muhc-wXVjNo', composer: 'Lichner' },
  { id: 'short-story-lh', title: 'A Short Story — Left Hand', youtubeId: 'VWKcYqcMkC8', composer: 'Lichner' },
  { id: 'short-story-rh', title: 'A Short Story — Right Hand', youtubeId: 'cVe5yD9OiGg', composer: 'Lichner' },
  { id: 'happy-farmer', title: 'The Happy Farmer', youtubeId: 'whUpzz1yAs0', composer: 'Schumann' },
  { id: 'happy-farmer-lh', title: 'The Happy Farmer — Left Hand', youtubeId: 'BNa-bCVdxl0', composer: 'Schumann' },
  { id: 'happy-farmer-rh', title: 'The Happy Farmer — Right Hand', youtubeId: 'UF1qcm-fXvs', composer: 'Schumann' },
  { id: 'minuet-1', title: 'Minuet 1 in G, BWV 822', youtubeId: '_7tFgU0neRw', composer: 'Bach' },
  { id: 'minuet-1-lh', title: 'Minuet 1 in G, BWV 822 — Left Hand', youtubeId: 'aT9Nby7_vak', composer: 'Bach' },
  { id: 'minuet-1-rh', title: 'Minuet 1 in G, BWV 822 — Right Hand', youtubeId: 'cs6q2pcV0BI', composer: 'Bach' },

  // From Minuet 2: Right Hand + Left Hand + Both Hands.
  { id: 'minuet-2-rh', title: 'Minuet 2 in G — Right Hand', youtubeId: 'bfcmyL8hcRo', composer: 'Bach' },
  { id: 'minuet-2-lh', title: 'Minuet 2 in G — Left Hand', youtubeId: 'obDC3rsAaEw', composer: 'Bach' },
  { id: 'minuet-2-both', title: 'Minuet 2 in G — Both Hands', youtubeId: '1MNm51HxZ2U', composer: 'Bach' },
  { id: 'minuet-3-lh', title: 'Minuet 3 in Gm, BWV 822 — Left Hand', youtubeId: 'dnBumYZLeFE', composer: 'Bach' },
  { id: 'minuet-3-rh', title: 'Minuet 3 in Gm, BWV 822 — Right Hand', youtubeId: 'QwMvQeTwvQQ', composer: 'Bach' },
  { id: 'minuet-3-both', title: 'Minuet 3 in Gm, BWV 822 — Both Hands', youtubeId: 'ZMU1HkJEuls', composer: 'Bach' },
  { id: 'cradle-song-rh', title: 'Cradle Song — Right Hand', youtubeId: 'oqIpwnvFUBU' },
  { id: 'cradle-song-lh', title: 'Cradle Song — Left Hand', youtubeId: 'DuzVHuwImXU' },
  { id: 'cradle-song-both', title: 'Cradle Song — Both Hands', youtubeId: 'cbGNBYjUS7M' },
  // Combined Cradle Song view (one dropdown entry; the three per-hand ids above stay for saved data/titles).
  { id: 'cradle-song', title: 'Cradle Song', youtubeId: 'cbGNBYjUS7M' },

  { id: 'arietta-lh', title: 'Arietta — Left Hand', youtubeId: 'wmnzCAEw3rE', composer: 'Mozart' },
  { id: 'arietta-rh', title: 'Arietta — Right Hand', youtubeId: 'qMH2T3buuE0', composer: 'Mozart' },
  { id: 'arietta-both', title: 'Arietta — Both Hands', youtubeId: 'v16VTzugoe8', composer: 'Mozart' },
  { id: 'hungarian-folk-song-lh', title: 'Hungarian Folk Song — Left Hand', youtubeId: 'yGWg4tyDNLI', composer: 'Bartók' },
  { id: 'hungarian-folk-song-rh', title: 'Hungarian Folk Song — Right Hand', youtubeId: 'U9ctUr_V_bs', composer: 'Bartók' },
  { id: 'hungarian-folk-song-both', title: 'Hungarian Folk Song — Both Hands', youtubeId: 'wFEzAWt8Xxs', composer: 'Bartók' },
  { id: 'melody-lh', title: 'Melody — Left Hand', youtubeId: 'wvWcEXzJHQk', composer: 'Schumann' },
  { id: 'melody-rh', title: 'Melody — Right Hand', youtubeId: 'rVg52XQQTuc', composer: 'Schumann' },
  { id: 'melody-both', title: 'Melody — Both Hands', youtubeId: 'RqPjegozqhk', composer: 'Schumann' },
  { id: 'minuet-114-lh', title: 'Minuet in G, BWV Anh. 114 — Left Hand', youtubeId: 'xYJIf555d1I', composer: 'Bach' },
  { id: 'minuet-114-rh', title: 'Minuet in G, BWV Anh. 114 — Right Hand', youtubeId: 'vpuZ5c-_8Ck', composer: 'Bach' },
  { id: 'minuet-114-both', title: 'Minuet in G, BWV Anh. 114 — Both Hands', youtubeId: 'AyK7CTmB7X4', composer: 'Bach' },
  { id: 'sonatina-g-moderato-lh', title: "Beethoven's Sonatina in G (Moderato) — Left Hand", youtubeId: 'WExa-90XPVA' },
  { id: 'sonatina-g-moderato-rh', title: "Beethoven's Sonatina in G (Moderato) — Right Hand", youtubeId: 'YYvGDpwsk-c' },
  { id: 'sonatina-g-moderato-both', title: "Beethoven's Sonatina in G (Moderato) — Both Hands", youtubeId: 'CRvynP5I6pg' },
  { id: 'sonatina-g-romance-lh', title: "Beethoven's Sonatina in G (Romance) — Left Hand", youtubeId: 'W6vetj7dwAU' },
  { id: 'sonatina-g-romance-rh', title: "Beethoven's Sonatina in G (Romance) — Right Hand", youtubeId: 'dDkE8NMhhvI' },
  { id: 'sonatina-g-romance-both', title: "Beethoven's Sonatina in G (Romance) — Both Hands", youtubeId: 'NRaOqLuV7Rs' },
  { id: 'children-at-play-lh', title: 'Children at Play — Left Hand', youtubeId: '4c-WvuP-t4c' },
  { id: 'children-at-play-rh', title: 'Children at Play — Right Hand', youtubeId: 'U8uMl8CjxF0' },
  { id: 'children-at-play-both', title: 'Children at Play — Both Hands', youtubeId: 'd6EHfJslFNA' },
]

export const SONGS: Song[] = [
  {
    id: 'ecossaise',
    title: 'Écossaise',
    composer: 'Beethoven',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'ecossaise-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'ecossaise-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'ecossaise' },
    ],
  },
  {
    id: 'short-story',
    title: 'A Short Story',
    composer: 'Lichner',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'short-story-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'short-story-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'short-story' },
    ],
  },
  {
    id: 'happy-farmer',
    title: 'The Happy Farmer',
    composer: 'Schumann',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'happy-farmer-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'happy-farmer-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'happy-farmer' },
    ],
  },
  {
    id: 'minuet-1',
    title: 'Minuet 1 in G, BWV 822',
    composer: 'Bach',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'minuet-1-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'minuet-1-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'minuet-1' },
    ],
  },
  {
    id: 'minuet-2',
    title: 'Minuet 2 in G',
    composer: 'Bach',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'minuet-2-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'minuet-2-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'minuet-2-both' },
    ],
  },
  {
    id: 'minuet-3',
    title: 'Minuet 3 in Gm, BWV 822',
    composer: 'Bach',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'minuet-3-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'minuet-3-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'minuet-3-both' },
    ],
  },
  {
    id: 'cradle-song',
    title: 'Cradle Song',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'cradle-song-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'cradle-song-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'cradle-song-both' },
    ],
  },
  {
    id: 'arietta',
    title: 'Arietta',
    composer: 'Mozart',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'arietta-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'arietta-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'arietta-both' },
    ],
  },
  {
    id: 'hungarian-folk-song',
    title: 'Hungarian Folk Song',
    composer: 'Bartók',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'hungarian-folk-song-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'hungarian-folk-song-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'hungarian-folk-song-both' },
    ],
  },
  {
    id: 'melody',
    title: 'Melody',
    composer: 'Schumann',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'melody-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'melody-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'melody-both' },
    ],
  },
  {
    id: 'minuet-114',
    title: 'Minuet in G, BWV Anh. 114',
    composer: 'Bach',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'minuet-114-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'minuet-114-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'minuet-114-both' },
    ],
  },
  {
    id: 'sonatina-g-moderato',
    title: "Beethoven's Sonatina in G (Moderato)",
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'sonatina-g-moderato-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'sonatina-g-moderato-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'sonatina-g-moderato-both' },
    ],
  },
  {
    id: 'sonatina-g-romance',
    title: "Beethoven's Sonatina in G (Romance)",
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'sonatina-g-romance-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'sonatina-g-romance-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'sonatina-g-romance-both' },
    ],
  },
  {
    id: 'children-at-play',
    title: 'Children at Play',
    hands: [
      { hand: 'lh', label: 'Left hand', pieceId: 'children-at-play-lh' },
      { hand: 'rh', label: 'Right hand', pieceId: 'children-at-play-rh' },
      { hand: 'both', label: 'Both hands', pieceId: 'children-at-play-both' },
    ],
  },
]

export function findSongForPieceId(pieceId: string): { song: Song; hand: SongHand } | null {
  if (pieceId === 'cradle-song' || pieceId.startsWith('cradle-song')) {
    const cradle = SONGS.find((s) => s.id === 'cradle-song')
    if (cradle) {
      const hand =
        cradle.hands.find((h) => h.pieceId === pieceId) ??
        cradle.hands.find((h) => h.hand === 'both') ??
        cradle.hands[0]
      return { song: cradle, hand }
    }
  }

  for (const song of SONGS) {
    for (const hand of song.hands) {
      if (hand.pieceId === pieceId) {
        return { song, hand }
      }
    }
  }

  // Fallback for base song id
  const direct = SONGS.find((s) => s.id === pieceId)
  if (direct && direct.hands.length > 0) {
    return { song: direct, hand: direct.hands[0] }
  }

  return null
}

export function getSongTitle(pieceId: string): string {
  const match = findSongForPieceId(pieceId)
  if (match) return match.song.title
  const p = PIECES.find((x) => x.id === pieceId)
  return p ? p.title.replace(/\s*—\s*(Right|Left|Both)\s*Hand/i, '') : pieceId
}
