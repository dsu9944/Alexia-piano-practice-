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
import { ChunkTimeline, type TimelineChunkItem } from './ChunkTimeline'
import { TimeEditor, type EditableItem } from './TimeEditor'
import { fmtMs, roundMs } from '../lib/timeFmt'
import { scrollEditorBelowVideo } from '../lib/editorScroll'

interface Props {
  pieceId: string
  templateKey: string
  handLabel: string
  youtubeRef: RefObject<YouTubePlayerHandle | null>
}

const round1 = roundMs
function fmt(n: number): string {
  return fmtMs(n)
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
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const loadGen = useRef(0)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const chunksRef = useRef(chunks)
  chunksRef.current = chunks
  const removedRef = useRef(removed)
  removedRef.current = removed

  useEffect(() => {
    if (editorOpen && editorRef.current) scrollEditorBelowVideo(editorRef.current, '.youtube-reference')
  }, [editorOpen, editId])

  const openEditor = (id: string | null) => {
    setEditId(id)
    setEditorOpen(true)
  }

  const updateChunk = (id: string, patch: { startSec?: number; endSec?: number }) => {
    const next = chunksRef.current.map((c) =>
      c.id === id
        ? {
            ...c,
            ...(patch.startSec !== undefined ? { youtubeStartSec: roundMs(patch.startSec) } : {}),
            ...(patch.endSec !== undefined ? { youtubeEndSec: roundMs(patch.endSec) } : {}),
          }
        : c,
    )
    void persist(next, removedRef.current)
  }
  const renameChunk = (id: string, label: string) => {
    void persist(
      chunksRef.current.map((c) => (c.id === id ? { ...c, label } : c)),
      removedRef.current,
    )
  }

  // Desktop keyboard shortcuts: S = mark start, E = mark end (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      const k = e.key.toLowerCase()
      if (k === 's') {
        e.preventDefault()
        markStart()
      } else if (k === 'e') {
        e.preventDefault()
        markEnd()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const gen = ++loadGen.current
    setLoaded(false)
    setSelectedId(null)
    setStart('')
    setEnd('')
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
    chunksRef.current = next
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
    void persist([...chunksRef.current, c], removed)
    setSelectedId(c.id)
    // Open the new chunk straight in the editor so it can be fine-tuned by ear.
    setEditId(c.id)
    setEditorOpen(true)
    setName('')
    setStart('')
    setEnd('')
    setStatus(`Saved “${label}” (${fmt(a)}s → ${fmt(b)}s) for ${handLabel}.`)
  }

  const replay = (c: PracticeSection) => {
    setSelectedId(c.id)
    youtubeRef.current?.playClip(c.youtubeStartSec, c.youtubeEndSec)
    setStatus(`▶ Replaying “${c.label}” (${fmt(c.youtubeStartSec)}s → ${fmt(c.youtubeEndSec)}s).`)
  }

  const remove = (c: PracticeSection) => {
    if (editId === c.id) {
      setEditorOpen(false)
      setEditId(null)
    }
    const builtIn = builtInChunks(templateKey) ?? []
    const nextRemoved = builtIn.some((b) => b.id === c.id) ? [...new Set([...removed, c.id])] : removed
    void persist(
      chunks.filter((x) => x.id !== c.id),
      nextRemoved,
    )
    if (selectedId === c.id) setSelectedId(null)
    setStatus(`Removed “${c.label}” from this browser’s list.`)
  }

  const handleUndoDelete = (c: PracticeSection, index: number) => {
    const builtIn = builtInChunks(templateKey) ?? []
    const nextRemoved = builtIn.some((b) => b.id === c.id) ? removed.filter((id) => id !== c.id) : removed
    const nextChunks = [...chunks]
    const insertIdx = Math.max(0, Math.min(index, nextChunks.length))
    nextChunks.splice(insertIdx, 0, c)
    void persist(nextChunks, nextRemoved)
    setSelectedId(c.id)
    setStatus(`Restored “${c.label}”.`)
  }

  const timelineItems: TimelineChunkItem[] = chunks.map((c) => ({
    section: c,
    startSec: c.youtubeStartSec,
    endSec: c.youtubeEndSec,
  }))

  return (
    <div className="hand-chunks card">
      <div className="cradle-chunk-header chunks-header">
        <h3>Chunks — {handLabel}</h3>
        <button
          type="button"
          className="btn tiny ghost edit-sections-btn"
          aria-expanded={editorOpen}
          onClick={() => {
            setEditId(null)
            setEditorOpen((v) => !v)
          }}
        >
          {editorOpen ? 'Hide section editor' : '⚙️ Edit sections'}
        </button>
      </div>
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
              <input id="hc-start" type="number" inputMode="decimal" step="0.001" min="0" value={start}
                onChange={(e) => setStart(e.target.value)} />
              <button type="button" className="btn secondary big-mark big-mark-start" onClick={markStart}>
                ● Mark start
              </button>
            </div>
          </div>
          <div className="quick-chunk-field">
            <label htmlFor="hc-end">End (sec)</label>
            <div className="quick-chunk-input-wrap">
              <input id="hc-end" type="number" inputMode="decimal" step="0.001" min="0" value={end}
                onChange={(e) => setEnd(e.target.value)} />
              <button type="button" className="btn secondary big-mark big-mark-end" onClick={markEnd}>
                ■ Mark end
              </button>
            </div>
          </div>
          <div className="quick-chunk-field flex-name">
            <label htmlFor="hc-name">Name</label>
            <input id="hc-name" type="text" placeholder={`Line ${chunks.length + 1}, or e.g. Bars 1–2`} value={name}
              onChange={(e) => setName(e.target.value)} />
          </div>
          <button type="button" className="btn primary save-chunk-btn" onClick={saveChunk}
            disabled={start.trim() === '' || end.trim() === ''}>
            💾 Save chunk
          </button>
        </div>
        <p className="hint mark-hint">
          Tap the big Mark start / Mark end buttons while the video plays (they use the exact moment you tap, to the
          millisecond). On a computer you can also press S for start and E for end.
        </p>
      </div>

      {loaded && chunks.length === 0 ? (
        <p className="hint">No chunks saved yet for {handLabel}.</p>
      ) : (
        <ChunkTimeline
          chunks={timelineItems}
          selectedId={selectedId}
          onSelectChunk={(c) => replay(c)}
          onDeleteChunk={(c) => remove(c)}
          onUndoDelete={handleUndoDelete}
          onEditChunk={(c) => openEditor(c.id)}
          getPlayer={() => youtubeRef.current}
          videoKey={templateKey}
          ariaLabel={`Saved chunks timeline for ${handLabel}`}
        />
      )}
      {source === 'old-template' && (
        <p className="hint">Showing this piece’s earlier saved sections as a starting point.</p>
      )}
      {source === 'built-in' && <p className="hint">Showing the chunks saved with the app.</p>}

      {editorOpen && (
        <div ref={editorRef}>
          <TimeEditor
            title={`Edit sections — ${handLabel}`}
            items={(editId ? chunks.filter((c) => c.id === editId) : chunks)
              .slice()
              .sort((a, b) => (editId ? 0 : a.youtubeStartSec - b.youtubeStartSec || a.youtubeEndSec - b.youtubeEndSec))
              .map(
                (c): EditableItem => ({
                  id: c.id,
                  label: c.label,
                  startSec: c.youtubeStartSec,
                  endSec: c.youtubeEndSec,
                }),
              )}
            getPlayer={() => youtubeRef.current}
            onChange={updateChunk}
            onRename={renameChunk}
            onDelete={(id) => {
              const c = chunksRef.current.find((x) => x.id === id)
              if (c) remove(c)
            }}
            onClose={() => {
              setEditorOpen(false)
              setEditId(null)
            }}
            emptyText={`No chunks saved yet for ${handLabel}.`}
          />
          {editId && chunks.length > 1 && (
            <button type="button" className="btn secondary te-show-all" onClick={() => setEditId(null)}>
              Show all {chunks.length} sections
            </button>
          )}
        </div>
      )}
    </div>
  )
}
