import { PIECES } from '../data/pieces'
import type { Piece } from '../types'

/** Dropdown list: the three per-hand Cradle Song entries become one "Cradle Song" entry. */
const CRADLE_COMBINED = PIECES.find((p) => p.id === 'cradle-song')
const ORDERED_DROPDOWN: Piece[] = (() => {
  const out: Piece[] = []
  let inserted = false
  for (const p of PIECES) {
    if (p.id.startsWith('cradle-song')) {
      if (!inserted && CRADLE_COMBINED) out.push(CRADLE_COMBINED)
      inserted = true
      continue
    }
    if (p.id === 'cradle-song') continue
    out.push(p)
  }
  return out
})()

interface Props {
  selectedId: string
  onSelect: (piece: Piece) => void
}

export function PiecePicker({ selectedId, onSelect }: Props) {
  const handleChange = (e: { target: { value: string } }) => {
    const piece = PIECES.find((p) => p.id === e.target.value)
    if (piece) onSelect(piece)
  }

  return (
    <div className="piece-picker">
      <label htmlFor="piece-select" className="piece-select-label">
        Choose a piece
      </label>
      <p className="hint">
        {selectedId === 'cradle-song'
          ? 'Suzuki Piano School Book 2 — pick a piece to listen and play, chunk by chunk.'
          : 'Suzuki Piano School Book 2 — pick a piece to listen, record, and mark practice sections.'}
      </p>
      <select
        id="piece-select"
        className="piece-select"
        value={selectedId}
        onChange={handleChange}
      >
        {ORDERED_DROPDOWN.map((piece, i) => (
          <option key={piece.id} value={piece.id}>
            {i + 1}. {piece.title}
            {piece.composer ? ` — ${piece.composer}` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}
