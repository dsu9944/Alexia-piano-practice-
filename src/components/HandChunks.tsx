import { useEffect, useRef, useState, type RefObject } from 'react'
import type { PracticeSection } from '../types'
import { builtInChunks } from '../data/chunkTemplates'
import { browserChunkKey } from '../lib/chunkKeys'
import {
  getPiecePracticeSections,
  getPiecePracticeSectionsWithLegacyFallback,
  savePiecePracticeSections,
} from '../lib/storage'
import type { YouTubePlayerHandle } from './YouTubePlayer'

interface Props {
  pieceId: string
  templateKey: string
  handLabel: string
  youtubeRef: RefObject<YouTubePlayerHandle | null>
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}
function fmt(n: number): string {
  return Number.isFinite(n) ? round1(n).toFixed(1) : '0.0'
}
function newId(): string {
  return 'chunk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
}

/**
 * Listen, stop, mark and save chunks (a bar or a line) for one song + hand.
 * Browser-saved chunks live under 'chunks::<song>::<hand>' in practiceSections.
 * Old templates (keyed by piece id) are only read as a starting point, never changed.
 */
export function HandChunks({ pieceId, templateKey, handLabel, youtubeRef }: Props) {
  const storeKey = browserChunkKey(templateKey)
  const [chunks, setChunks] = useState<PracticeSection[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [source, setSource] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [name, setName] = useState('')
  const [startMarked, setStartMarked] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const loadGen = useRef(0)

  useEffect(() => {
    const gen = ++loadGen.current
    setLoaded(false)
    setSelectedId(null)
    setStart('')
    setEnd('')
    setStartMarked(false)
    void (async () => {
      try {
        const saved = await getPiecePracticeSections(storeKey)
        const builtIn = builtInChunks(templateKey)
        if (gen !== loadGen.current) return
        if (saved) {
          const ids = new Set(saved.sections.map((s) => s.id))
          const gone = new Set(saved.removedBuiltInIds ?? [])
          const extra = (builtIn ?? []).filter((s) => !ids.has(s.id) && !gone.has(s.id))
          setChunks([...saved.sections, ...extra])
          setRemoved(saved.removedBuiltInIds ?? [])
          setSource(null)
        } else if (builtIn) {
          setChunks(builtIn)
          setRemoved([])
          setSource('built-in')
        } else {
          // Starting point: the old saved template for this piece/hand (read only).
          const { row } = await getPiecePracticeSectionsWithLegacyFallback(pieceId)
          if (gen !== loadGen.current) return
          setChunks((row?.sections ?? []).map((s) => ({ ...s })))
          setRemoved([])
          setSource(row?.sections?.length ? 'old-template' : null)
        }
      } catch (err) {
        console.error(err)
        if (gen === loadGen.current) setStatus('Could not load saved chunks.')
      } finally {
        if (gen === loadGen.current) setLoaded(true)
      }
    })()
  }, [pieceId, templateKey, storeKey])

  const persist = async (next: PracticeSection[], nextRemoved: string[]) => {
    setChunks(next)
    setRemoved(nextRemoved)
    setSource(null)
    try {
      await savePiecePracticeSections({
        pieceId: storeKey,
        sections: next,
        updatedAt: Date.now(),
        removedBuiltInIds: nextRemoved,
      })
    } catch (err) {
      console.error(err)
      setStatus('Could not save chunks in this browser.')
    }
  }

  const now = () => round1(youtubeRef.current?.getCurrentTime() ?? 0)

  const markStart = () => {
    youtubeRef.current?.releaseClip?.()
    const t = now()
    setStart(String(t))
    setStartMarked(true)
    setStatus(`Start marked at ${fmt(t)}s. Play on, stop at the end of the bar or line, then Mark end.`)
  }
  const markEnd = () => {
    youtubeRef.current?.releaseClip?.()
    const t = now()
    youtubeRef.current?.pause()
    setEnd(String(t))
    setStatus(`End marked at ${fmt(t)}s. Give the chunk a name and tap Save chunk.`)
  }

  const saveChunk = () => {
    const a = round1(parseFloat(start))
    const b = round1(parseFloat(end))
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
      setStatus('Mark start and Mark end first.')
      return
    }
    if (b <= a) {
      setStatus('The end must be after the start.')
      return
    }
    const label = name.trim() || `Line ${chunks.length + 1}`
    const c: PracticeSection = { id: newId(), label, youtubeStartSec: a, youtubeEndSec: b }
    void persist([...chunks, c], removed)
    setSelectedId(c.id)
    setName('')
    setStart('')
    setEnd('')
    setStartMarked(false)
    setStatus(`Saved “${label}” (${fmt(a)}s → ${fmt(b)}s) for ${handLabel}.`)
  }

  const replay = (c: PracticeSection) => {
    setSelectedId(c.id)
    youtubeRef.current?.playClip(c.youtubeStartSec, c.youtubeEndSec)
    setStatus(`▶ Replaying “${c.label}” (${fmt(c.youtubeStartSec)}s → ${fmt(c.youtubeEndSec)}s).`)
  }

  const remove = (c: PracticeSection) => {
    const builtIn = builtInChunks(templateKey) ?? []
    const nextRemoved = builtIn.some((b) => b.id === c.id) ? [...new Set([...removed, c.id])] : removed
    void persist(
      chunks.filter((x) => x.id !== c.id),
      nextRemoved,
    )
    if (selectedId === c.id) setSelectedId(null)
    setStatus(`Removed “${c.label}” from this browser’s list.`)
  }

  return (
    <div className="hand-chunks card">
      <h3>Chunks — {handLabel}</h3>
      {status && (
        <p className="section-status" role="status">
          {status}
        </p>
      )}
      <div className="quick-chunk-creator">
        <div className="quick-chunk-inputs">
          <div className="quick-chunk-field">
            <label htmlFor="hc-start">Start (sec)</label>
            <div className="quick-chunk-input-wrap">
              <input id="hc-start" type="number" inputMode="decimal" step="0.1" min="0" value={start}
                onChange={(e) => setStart(e.target.value)} />
              <button type="button" className="btn secondary tiny" onClick={markStart}>
                Mark start
              </button>
            </div>
          </div>
          <div className="quick-chunk-field">
            <label htmlFor="hc-end">End (sec)</label>
            <div className="quick-chunk-input-wrap">
              <input id="hc-end" type="number" inputMode="decimal" step="0.1" min="0" value={end}
                onChange={(e) => setEnd(e.target.value)} />
              <button type="button" className="btn secondary tiny" onClick={markEnd}>
                Mark end
              </button>
            </div>
          </div>
          <div className="quick-chunk-field flex-name">
            <label htmlFor="hc-name">Name</label>
            <input id="hc-name" type="text" placeholder={`Line ${chunks.length + 1}, or e.g. Bars 1–2`} value={name}
              onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="button" className="btn primary save-chunk-btn" onClick={saveChunk}
            disabled={!startMarked && start === ''}>
            💾 Save chunk
          </button>
        </div>
      </div>

      {loaded && chunks.length === 0 ? (
        <p className="hint">No chunks saved yet for {handLabel}.</p>
      ) : (
        <div className="cradle-chunk-chips" role="group" aria-label={`Saved chunks for ${handLabel}`}>
          {chunks.map((c) => (
            <div key={c.id} className={'cradle-chip-item' + (selectedId === c.id ? ' is-active' : '')}>
              <button type="button" className={'cradle-chip' + (selectedId === c.id ? ' is-active' : '')}
                aria-pressed={selectedId === c.id} onClick={() => replay(c)}>
                <span className="cradle-chip-title">{c.label}</span>
                <span className="cradle-chip-times">
                  ({fmt(c.youtubeStartSec)}s → {fmt(c.youtubeEndSec)}s)
                </span>
              </button>
              <button type="button" className="btn tiny secondary cradle-replay-btn" onClick={() => replay(c)}
                aria-label={`Replay ${c.label}`}>
                ▶ Replay
              </button>
              <button type="button" className="btn tiny ghost cradle-editor-delete" onClick={() => remove(c)}
                aria-label={`Remove ${c.label}`}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {source === 'old-template' && (
        <p className="hint">Showing this piece’s earlier saved sections as a starting point.</p>
      )}
      {source === 'built-in' && <p className="hint">Showing the chunks saved with the app.</p>}
    </div>
  )
}
