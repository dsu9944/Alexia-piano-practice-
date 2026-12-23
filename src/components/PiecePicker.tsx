import { SONGS, findSongForPieceId, type SongHand } from '../data/pieces'
import { PIECES } from '../data/pieces'
import type { Piece } from '../types'

interface Props {
  selectedId: string
  onSelect: (piece: Piece) => void
}

export function PiecePicker({ selectedId, onSelect }: Props) {
  const currentMatch = findSongForPieceId(selectedId)
  const currentSong = currentMatch?.song ?? SONGS[0]
  const currentHand = currentMatch?.hand ?? currentSong.hands[0]

  const handleSongChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const targetSongId = e.target.value
    const song = SONGS.find((s) => s.id === targetSongId)
    if (!song || song.hands.length === 0) return

    // Pick hand matching current selection if available, else first hand
    const nextHand = song.hands.find((h) => h.hand === currentHand.hand) ?? song.hands[0]
    const piece = PIECES.find((p) => p.id === nextHand.pieceId)
    if (piece) onSelect(piece)
  }

  const handleHandClick = (hand: SongHand) => {
    const piece = PIECES.find((p) => p.id === hand.pieceId)
    if (piece) onSelect(piece)
  }

  return (
    <div className="piece-picker">
      <label htmlFor="piece-select" className="piece-select-label">
        Choose a piece
      </label>

      <select
        id="piece-select"
        className="piece-select"
        value={currentSong.id}
        onChange={handleSongChange}
      >
        {SONGS.map((song) => (
          <option key={song.id} value={song.id}>
            {song.title}
          </option>
        ))}
      </select>

      {currentSong.hands.length > 1 && (
        <div className="hand-selector" role="group" aria-label="Choose hand">
          {currentSong.hands.map((h) => {
            const isActive =
              selectedId === h.pieceId ||
              (currentSong.id === 'cradle-song' &&
                (selectedId === 'cradle-song' ? h.hand === 'both' : currentHand.hand === h.hand))
            return (
              <button
                key={h.pieceId}
                type="button"
                className={'btn hand-btn' + (isActive ? ' primary' : ' secondary')}
                aria-pressed={isActive}
                onClick={() => handleHandClick(h)}
              >
                {h.label}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
