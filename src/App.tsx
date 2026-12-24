import { useEffect, useRef, useState } from 'react'
import { CradleSongPractice } from './components/CradleSongPractice'
import { HandChunks } from './components/HandChunks'
import { TemplateExport } from './components/TemplateExport'
import { templateKeyForPiece } from './lib/chunkKeys'
import { PiecePicker } from './components/PiecePicker'
import { YouTubePlayer, type YouTubePlayerHandle } from './components/YouTubePlayer'
import { PIECES, getSongTitle } from './data/pieces'
import {
  getSelectedPieceId,
  migratePieceIdsOnce,
  setSelectedPieceId,
  isCradleSongId,
} from './lib/storage'
import type { Piece } from './types'
import './App.css'

export default function App() {
  const youtubeRef = useRef<YouTubePlayerHandle | null>(null)

  const [ready, setReady] = useState(false)
  const [piece, setPiece] = useState<Piece>(() => PIECES[0])
  const [cradleHand, setCradleHand] = useState<'lh' | 'rh' | 'both'>('both')
  const [migrateNote, setMigrateNote] = useState<string | null>(null)

  // One-time pieceId migration before loading saved data.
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
          const wantedId = isCradleSongId(rawId) ? 'cradle-song' : (rawId ?? PIECES[0].id)
          const selected = PIECES.find((p) => p.id === wantedId) ?? PIECES[0]
          if (isCradleSongId(rawId) && rawId) {
            setCradleHand(rawId.endsWith('-lh') ? 'lh' : rawId.endsWith('-rh') ? 'rh' : 'both')
          }
          setPiece(selected)
          setReady(true)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!ready) return
    setSelectedPieceId(
      piece.id === 'cradle-song' && cradleHand !== 'both' ? `cradle-song-${cradleHand}` : piece.id,
    )
  }, [ready, piece.id, cradleHand])

  const handleSelectPiece = (p: Piece) => {
    if (isCradleSongId(p.id)) {
      if (p.id !== 'cradle-song') {
        setCradleHand(p.id.endsWith('-lh') ? 'lh' : p.id.endsWith('-rh') ? 'rh' : 'both')
      }
      const shared = PIECES.find((x) => x.id === 'cradle-song') ?? p
      setPiece(shared)
      return
    }
    setPiece(p)
  }

  const handleCradleHandChange = (h: 'lh' | 'rh' | 'both') => {
    setCradleHand(h)
  }

  const isCradleSong = isCradleSongId(piece.id)
  const displayTitle = getSongTitle(piece.id)

  return (
    <div className="app">
      {migrateNote && (
        <p className="hint" role="status" style={{ margin: '0 0 0.75rem' }}>
          {migrateNote}
        </p>
      )}

      <PiecePicker
        selectedId={
          piece.id === 'cradle-song' && cradleHand !== 'both' ? `cradle-song-${cradleHand}` : piece.id
        }
        onSelect={handleSelectPiece}
      />

      <main className="main">
        <div className="piece-heading">
          <h2>{displayTitle}</h2>
          {piece.composer && <p className="composer">{piece.composer}</p>}
        </div>

        {isCradleSong ? (
          <CradleSongPractice
            selectedHand={cradleHand}
            onHandChange={handleCradleHandChange}
            hideHandSwitcher
          />
        ) : (
          <>
            <div className="youtube-reference card">
              <YouTubePlayer
                ref={youtubeRef}
                youtubeId={piece.youtubeId}
                title={piece.title}
              />
            </div>

            <HandChunks
              key={piece.id}
              pieceId={piece.id}
              templateKey={templateKeyForPiece(piece.id).key}
              youtubeRef={youtubeRef}
              handLabel={
                piece.id.endsWith('-lh')
                  ? 'Left hand'
                  : piece.id.endsWith('-rh')
                    ? 'Right hand'
                    : piece.id.endsWith('-both')
                      ? 'Both hands'
                      : 'this video'
              }
            />
          </>
        )}
      </main>

      <TemplateExport />

      <footer className="footer">
        <p>Saved chunks stay in this browser (IndexedDB).</p>
      </footer>
    </div>
  )
}
