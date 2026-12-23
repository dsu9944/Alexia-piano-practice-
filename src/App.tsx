import { useCallback, useEffect, useRef, useState } from 'react'
import { CradleSongPractice } from './components/CradleSongPractice'
import { PieceNotes } from './components/PieceNotes'
import { PiecePicker } from './components/PiecePicker'
import { PracticeSections } from './components/PracticeSections'
import { ProgressProfile } from './components/ProgressProfile'
import { Recorder } from './components/Recorder'
import { TakePlayer, type TakePlayerHandle } from './components/TakePlayer'
import { TakesList } from './components/TakesList'
import { YouTubePlayer, type YouTubePlayerHandle } from './components/YouTubePlayer'
import { PIECES } from './data/pieces'
import {
  countTakesByPiece,
  deleteTake,
  getPieceNotes,
  getSelectedPieceId,
  getTakesForPiece,
  migratePieceIdsOnce,
  savePieceNotes,
  saveTake,
  setSelectedPieceId,
  updateTakeNotes,
  CRADLE_LEGACY_IDS,
  getCradleNotes,
  getCradleTakes,
  isCradleSongId,
} from './lib/storage'
import type { Piece, Take } from './types'
import './App.css'

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function pieceTitle(pieceId: string): string {
  return PIECES.find((p) => p.id === pieceId)?.title ?? pieceId
}

export default function App() {
  const youtubeRef = useRef<YouTubePlayerHandle | null>(null)
  const takePlayerRef = useRef<TakePlayerHandle | null>(null)

  const [ready, setReady] = useState(false)
  const [piece, setPiece] = useState<Piece>(() => PIECES[0])
  const [takes, setTakes] = useState<Take[]>([])
  const [selectedTake, setSelectedTake] = useState<Take | null>(null)
  const [notes, setNotes] = useState('')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [migrateNote, setMigrateNote] = useState<string | null>(null)
  const [otherPieceCounts, setOtherPieceCounts] = useState<{ id: string; title: string; count: number }[]>(
    [],
  )
  const [gamifyTick, setGamifyTick] = useState(0)
  const bumpGamify = useCallback(() => setGamifyTick((n) => n + 1), [])

  // One-time pieceId migration before loading takes / templates.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const result = await migratePieceIdsOnce()
        if (cancelled) return
        if (result.ran && result.restoredTemplates.length > 0) {
          setMigrateNote('Restored saved template from earlier piece name.')
        }
      } catch (err) {
        console.error('pieceId migration failed', err)
      } finally {
        if (!cancelled) {
          const rawId = getSelectedPieceId()
          const wantedId = isCradleSongId(rawId) ? 'cradle-song' : rawId
          const selected = PIECES.find((p) => p.id === wantedId) ?? PIECES[0]
          setPiece(selected)
          setReady(true)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const refreshTakes = useCallback(async (pieceId: string, preferTakeId?: string) => {
    try {
      setLoadError(null)
      const list =
        pieceId === 'cradle-song' ? await getCradleTakes() : await getTakesForPiece(pieceId)
      setTakes(list)
      setSelectedTake((prev) => {
        if (preferTakeId) {
          return list.find((t) => t.id === preferTakeId) ?? list[0] ?? null
        }
        if (!prev) return list[0] ?? null
        return list.find((t) => t.id === prev.id) ?? list[0] ?? null
      })

      if (list.length === 0) {
        const counts = await countTakesByPiece()
        const folded: Record<string, number> = {}
        for (const [id, n] of Object.entries(counts)) {
          const key = CRADLE_LEGACY_IDS.includes(id) ? 'cradle-song' : id
          folded[key] = (folded[key] ?? 0) + n
        }
        const others = Object.entries(folded)
          .filter(([id, n]) => id !== pieceId && n > 0)
          .map(([id, count]) => ({ id, title: pieceTitle(id), count }))
          .sort((a, b) => b.count - a.count)
        setOtherPieceCounts(others)
      } else {
        setOtherPieceCounts([])
      }
    } catch (err) {
      console.error(err)
      setLoadError(
        'Could not load saved takes from this browser. Your recordings are usually still on this device — try Retry, or check you are on the same browser/device.',
      )
      setTakes([])
      setOtherPieceCounts([])
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    setSelectedPieceId(piece.id)
    void refreshTakes(piece.id)
    const notesPromise = piece.id === 'cradle-song' ? getCradleNotes() : getPieceNotes(piece.id)
    void notesPromise.then((n) => setNotes(n?.text ?? ''))
  }, [ready, piece.id, refreshTakes])

  const handleSelectPiece = (p: Piece) => {
    setPiece(p)
    setSelectedTake(null)
  }

  const handleSaveTake = async (blob: Blob, durationMs: number) => {
    const take: Take = {
      id: newId(),
      pieceId: piece.id,
      createdAt: Date.now(),
      durationMs,
      blob,
      notes: '',
    }
    await saveTake(take)
    // Auto-select the new take so Practice sections Alexia controls + takeRef wire immediately.
    await refreshTakes(piece.id, take.id)
    setSelectedTake(take)
  }

  const handleDelete = async (id: string) => {
    await deleteTake(id)
    await refreshTakes(piece.id)
  }

  const handleTakeNotes = async (id: string, text: string) => {
    await updateTakeNotes(id, text)
    setTakes((prev) => prev.map((t) => (t.id === id ? { ...t, notes: text } : t)))
    setSelectedTake((prev) => (prev && prev.id === id ? { ...prev, notes: text } : prev))
  }

  const handleNotesChange = (text: string) => {
    setNotes(text)
    void savePieceNotes(piece.id, text)
  }

  const isCradleSong = piece.id === 'cradle-song'

  return (
    <div className="app">
      <header className="hero">
        <div>
          <p className="eyebrow">Suzuki Piano School · Book 2</p>
          <h1>Alexia Piano Practice</h1>
          {isCradleSong ? (
            <p className="tagline">
              Listen to the Cradle Song video and play along: pick a chunk, then Listen, Left hand,
              Right hand and Both hands, 5 or 10 times each. All on this device — no account, no auto
              scoring.
            </p>
          ) : (
            <p className="tagline">
              Record Alexia’s take, mark her section times against the saved YouTube template, and
              compare by ear. Joe can add Stars and Stickers. All on this device — no account, no auto
              scoring.
            </p>
          )}
        </div>
      </header>

      {migrateNote && (
        <p className="hint" role="status" style={{ margin: '0 0 0.75rem' }}>
          {migrateNote}
        </p>
      )}

      {loadError && (
        <div className="error banner-error load-error" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn secondary tiny" onClick={() => void refreshTakes(piece.id)}>
            Retry
          </button>
        </div>
      )}

      <PiecePicker selectedId={piece.id} onSelect={handleSelectPiece} />

      <main className="main">
        <div className="piece-heading">
          <h2>{piece.title}</h2>
          {piece.composer && <p className="composer">{piece.composer}</p>}
        </div>

        {isCradleSong ? (
          <>
            <CradleSongPractice />
            <PieceNotes value={notes} onChange={handleNotesChange} />
            <details className="cradle-older-recordings card">
              <summary className="cradle-older-summary">
                Older recordings &amp; progress profile
              </summary>
              <p className="hint" style={{ marginTop: '0.5rem' }}>
                Existing recordings for Cradle Song stay saved below.
              </p>
              <Recorder onSave={handleSaveTake} />
              <ProgressProfile pieceId={piece.id} takes={takes} refreshKey={gamifyTick} />
              <TakesList
                takes={takes}
                selectedId={selectedTake?.id ?? null}
                onSelect={setSelectedTake}
                onDelete={handleDelete}
                onUpdateNotes={handleTakeNotes}
                refreshKey={gamifyTick}
              />
              <TakePlayer ref={takePlayerRef} take={selectedTake} />
            </details>
          </>
        ) : (
          <>
            <Recorder onSave={handleSaveTake} />

            <PracticeSections
              pieceId={piece.id}
              takeId={selectedTake?.id ?? null}
              youtubeRef={youtubeRef}
              takeRef={takePlayerRef}
              onGamificationChange={bumpGamify}
            />

            <ProgressProfile pieceId={piece.id} takes={takes} refreshKey={gamifyTick} />

            {!loadError && takes.length === 0 && otherPieceCounts.length > 0 && (
              <div className="recover-hint card" role="status">
                <p className="hint" style={{ marginBottom: '0.5rem' }}>
                  No takes for this piece — check the piece dropdown. Recordings may be under another piece.
                </p>
                <ul className="recover-counts">
                  {otherPieceCounts.map((row) => (
                    <li key={row.id}>
                      <button
                        type="button"
                        className="linkish"
                        onClick={() => {
                          const p = PIECES.find((x) => x.id === row.id)
                          if (p) handleSelectPiece(p)
                        }}
                      >
                        {row.title}
                      </button>
                      {' — '}
                      {row.count} take{row.count === 1 ? '' : 's'}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <TakesList
              takes={takes}
              selectedId={selectedTake?.id ?? null}
              onSelect={setSelectedTake}
              onDelete={handleDelete}
              onUpdateNotes={handleTakeNotes}
              refreshKey={gamifyTick}
            />
            <TakePlayer ref={takePlayerRef} take={selectedTake} />

            <PieceNotes value={notes} onChange={handleNotesChange} />

            <details className="youtube-reference card">
              <summary className="youtube-reference-summary">
                YouTube reference (for cutting template)
              </summary>
              <p className="hint youtube-reference-hint">
                Optional — open when marking or tweaking the piece’s YouTube template. Daily practice can
                stay on record + Alexia times.
              </p>
              <YouTubePlayer ref={youtubeRef} youtubeId={piece.youtubeId} title={piece.title} />
            </details>
          </>
        )}
      </main>

      <footer className="footer">
        <p>
          Recordings, notes, and section marks stay in this browser (IndexedDB). YouTube audio is never
          downloaded — compare by ear with short clips you mark yourself.
        </p>
      </footer>
    </div>
  )
}
