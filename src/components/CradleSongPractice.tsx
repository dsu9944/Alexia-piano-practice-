import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { PracticeSection } from '../types'
import {
  getCradleHandPracticeSections,
  savePiecePracticeSections,
} from '../lib/storage'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import { builtInChunks } from '../data/chunkTemplates'
import { ChunkTimeline, type TimelineChunkItem } from './ChunkTimeline'
import { TimeEditor, type EditableItem } from './TimeEditor'
import { fmtMs, roundMs } from '../lib/timeFmt'
import { scrollEditorBelowVideo } from '../lib/editorScroll'

type HandOption = 'lh' | 'rh' | 'both'

const HANDS: HandOption[] = ['lh', 'rh', 'both']

const VIDEOS: Record<HandOption, { title: string; short: string; youtubeId: string; icon: string }> = {
  lh: { title: 'Left Hand', short: 'Left', youtubeId: 'DuzVHuwImXU', icon: '🖐️' },
  rh: { title: 'Right Hand', short: 'Right', youtubeId: 'oqIpwnvFUBU', icon: '✋' },
  both: { title: 'Both Hands', short: 'Both', youtubeId: 'cbGNBYjUS7M', icon: '👐' },
}

const round1 = roundMs

function formatSec(n: number): string {
  return fmtMs(n)
}

function newSectionId(): string {
  return 'sec-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)
}

function windowFor(section: PracticeSection, hand: HandOption): { startSec: number; endSec: number } {
  const h = section.handTimings?.[hand]
  if (h && Number.isFinite(h.startSec) && Number.isFinite(h.endSec) && h.endSec > h.startSec) {
    return { startSec: h.startSec, endSec: h.endSec }
  }
  return { startSec: section.youtubeStartSec, endSec: section.youtubeEndSec }
}

interface Props {
  selectedHand?: HandOption
  onHandChange?: (h: HandOption) => void
  /** Hide the inner hand buttons when the song picker above already shows hand buttons. */
  hideHandSwitcher?: boolean
}

export function CradleSongPractice({ selectedHand = 'both', onHandChange, hideHandSwitcher = false }: Props) {
  const lhRef = useRef<YouTubePlayerHandle | null>(null)
  const rhRef = useRef<YouTubePlayerHandle | null>(null)
  const bothRef = useRef<YouTubePlayerHandle | null>(null)
  const ytRefs: Record<HandOption, MutableRefObject<YouTubePlayerHandle | null>> = {
    lh: lhRef,
    rh: rhRef,
    both: bothRef,
  }

  const [hand, setHand] = useState<HandOption>(selectedHand)
  const handRef = useRef(hand)
  handRef.current = hand

  useEffect(() => {
    if (selectedHand && selectedHand !== hand) {
      // Switching hands: stop the previous hand's video (it stays mounted but hidden)
      // and close the editor so it doesn't keep looping the old hand.
      stopRun()
      pauseAll()
      setEditorOpen(false)
      setEditId(null)
      setHand(selectedHand)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedHand])

  const [sections, setSections] = useState<PracticeSection[]>([])
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const [loaded, setLoaded] = useState(false)
  const [seededFrom, setSeededFrom] = useState<string | null>(null)
  const removedRef = useRef<Record<HandOption, string[]>>({ lh: [], rh: [], both: [] })
  const [status, setStatus] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const editorRef = useRef<HTMLDivElement | null>(null)
  const editIdRef = useRef(editId)
  editIdRef.current = editId

  useEffect(() => {
    if (editorOpen && editorRef.current) scrollEditorBelowVideo(editorRef.current, '.cradle-video-stack')
  }, [editorOpen, editId])

  // Desktop keyboard shortcuts: S = mark start, E = mark end (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      const k = e.key.toLowerCase()
      if (k !== 's' && k !== 'e') return
      e.preventDefault()
      const p = ytRefs[handRef.current].current
      p?.releaseClip?.()
      const t = roundMs(p?.getCurrentTime() ?? 0)
      if (k === 's') {
        setNewStartSec(String(t))
        setStatus('Start marked at ' + formatSec(t) + 's. Keep playing, then Mark end at the end of the bar or line.')
      } else {
        p?.pause()
        setNewEndSec(String(t))
        setStatus('End marked at ' + formatSec(t) + 's. Name it (or leave blank) and tap Save chunk.')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Quick Chunk Creator fields
  const [newStartSec, setNewStartSec] = useState('')
  const [newEndSec, setNewEndSec] = useState('')
  const [newName, setNewName] = useState('')

  // Chunk choice: single section
  const [selectedIdx, setSelectedIdx] = useState(0)

  const pollRef = useRef<number | null>(null)

  // ---- load sections per hand ----
  useEffect(() => {
    let cancelled = false
    setLoaded(false)
    void (async () => {
      try {
        const { row, seededFrom: from } = await getCradleHandPracticeSections(hand)
        if (cancelled) return
        const list = row?.sections ?? []
        removedRef.current[hand] = row?.removedBuiltInIds ?? []
        setSections(list)
        setSeededFrom(from)
      } catch (err) {
        console.error(err)
        if (!cancelled) setStatus('Could not load sections for Cradle Song.')
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [hand])

  const persistSectionsForHand = useCallback(
    async (list: PracticeSection[], targetHand: HandOption, quiet = false) => {
      try {
        const perHandKey = `cradle-song::${targetHand}`
        await savePiecePracticeSections({
          pieceId: perHandKey,
          sections: list,
          updatedAt: Date.now(),
          removedBuiltInIds: removedRef.current[targetHand],
        })
        setSeededFrom(null)
        if (!quiet) setStatus(`Saved chunks for ${VIDEOS[targetHand].title}.`)
      } catch (err) {
        console.error(err)
        setStatus('Could not save sections.')
      }
    },
    [],
  )

  const applySections = (next: PracticeSection[]) => {
    sectionsRef.current = next
    setSections(next)
    void persistSectionsForHand(next, hand, true)
  }

  // ---- chunk window ----
  const lastIdx = Math.max(0, sections.length - 1)
  const chunk = (() => {
    if (sections.length === 0) return null
    const idx = Math.min(selectedIdx, lastIdx)
    return sections[idx] ?? null
  })()

  const chunkWindow = (h: HandOption) => {
    if (!chunk) return null
    return windowFor(chunk, h)
  }

  const clearTimers = () => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
  }

  const pauseAll = () => {
    for (const h of HANDS) ytRefs[h].current?.stopClip()
  }

  const stopRun = useCallback((message?: string) => {
    clearTimers()
    pauseAll()
    if (message) setStatus(message)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    return () => {
      clearTimers()
    }
  }, [])

  // ---- quick chunk creation ----
  const handleSaveNewChunk = () => {
    if (newStartSec === '' || newEndSec === '') {
      setStatus('Tap Mark start where the bar or line begins, then Mark end where it finishes.')
      return
    }
    const start = round1(parseFloat(newStartSec) || 0)
    const end = round1(parseFloat(newEndSec) || 0)
    if (end <= start) {
      setStatus('Chunk end time must be greater than start time.')
      return
    }
    const label = newName.trim() || `Line ${sections.length + 1}`
    const newSec: PracticeSection = {
      id: newSectionId(),
      label,
      youtubeStartSec: start,
      youtubeEndSec: end,
    }
    const nextSections = [...sections, newSec]
    applySections(nextSections)
    setNewName('')
    setNewStartSec('')
    setNewEndSec('')
    setSelectedIdx(nextSections.length - 1)
    setEditId(newSec.id)
    setEditorOpen(true)
    setStatus(`Saved chunk "${label}" (${formatSec(start)}s → ${formatSec(end)}s) for ${VIDEOS[hand].title}.`)
  }

  const replayChunk = (s: PracticeSection) => {
    stopRun()
    const w = windowFor(s, handRef.current)
    ytRefs[handRef.current].current?.playClip(w.startSec, w.endSec)
  }

  // ---- section editing ----
  const addSection = () => {
    const prev = sections[sections.length - 1]
    const start = prev ? prev.youtubeEndSec : 0
    const next: PracticeSection = {
      id: newSectionId(),
      label: 'Section ' + (sections.length + 1),
      youtubeStartSec: start,
      youtubeEndSec: round1(start + 20),
    }
    applySections([...sections, next])
    setStatus('Added “' + next.label + '”.')
  }

  const updateSection = (id: string, patch: Partial<PracticeSection>) => {
    const next = sectionsRef.current.map((s) => (s.id === id ? { ...s, ...patch } : s))
    applySections(next)
  }

  const deleteSection = (id: string) => {
    stopRun()
    if (editIdRef.current === id) {
      setEditorOpen(false)
      setEditId(null)
    }
    const builtIn = builtInChunks(`cradle-song::${handRef.current}`) ?? []
    if (builtIn.some((b) => b.id === id)) {
      const h = handRef.current
      removedRef.current[h] = [...new Set([...removedRef.current[h], id])]
    }
    applySections(sectionsRef.current.filter((s) => s.id !== id))
  }

  const handleUndoDelete = (s: PracticeSection, index: number) => {
    stopRun()
    const h = handRef.current
    const builtIn = builtInChunks(`cradle-song::${h}`) ?? []
    if (builtIn.some((b) => b.id === s.id)) {
      removedRef.current[h] = removedRef.current[h].filter((id) => id !== s.id)
    }
    const next = [...sectionsRef.current]
    const insertIdx = Math.max(0, Math.min(index, next.length))
    next.splice(insertIdx, 0, s)
    applySections(next)
    setStatus(`Restored chunk "${s.label}".`)
  }

  const activeVideo = VIDEOS[hand]

  const timelineItems: TimelineChunkItem[] = sections.map((s) => {
    const w = windowFor(s, hand)
    return {
      section: s,
      startSec: w.startSec,
      endSec: w.endSec,
    }
  })

  const currentActiveWindow = chunkWindow(hand)

  return (
    <div className="cradle-practice card">
      <div className="cradle-header">
        <h2>Listen &amp; mark chunks</h2>
      </div>

      {status && (
        <p className="section-status cradle-status" role="status">
          {status}
        </p>
      )}

      {/* Hand video switcher */}
      {!hideHandSwitcher && (
        <div className="cradle-hand-switcher" role="group" aria-label="Choose video">
          {HANDS.map((h) => (
            <button
              key={h}
              type="button"
              className={'cradle-hand-btn' + (hand === h ? ' is-active' : '')}
              aria-pressed={hand === h}
              data-hand={h}
              onClick={() => {
                stopRun()
                pauseAll()
                setHand(h)
                onHandChange?.(h)
              }}
            >
              <span className="cradle-hand-icon" aria-hidden="true">{VIDEOS[h].icon}</span>
              <span className="cradle-hand-title">{VIDEOS[h].title}</span>
            </button>
          ))}
        </div>
      )}

      {/* Video Stack */}
      <div className="cradle-video-stack">
        {HANDS.map((h) => (
          <div
            key={h}
            className={'cradle-video' + (hand === h ? ' is-active' : '')}
            aria-hidden={hand !== h}
            data-video={h}
            data-youtube-id={VIDEOS[h].youtubeId}
          >
            <YouTubePlayer
              ref={ytRefs[h]}
              youtubeId={VIDEOS[h].youtubeId}
              title={'Cradle Song — ' + VIDEOS[h].title}
            />
          </div>
        ))}
      </div>
      <p className="hint cradle-video-label">Showing: {activeVideo.title} video</p>

      {/* MERGED CARD: Chunks */}
      <div className="cradle-merged-card card">
        <div className="cradle-chunk-header">
          <h3>Chunks</h3>
          <button
            type="button"
            className="btn tiny ghost"
            aria-expanded={editorOpen}
            onClick={() => {
              setEditId(null)
              setEditorOpen((v) => !v)
            }}
          >
            {editorOpen ? 'Hide section editor' : '⚙️ Edit sections'}
          </button>
        </div>

        {/* Quick Chunk Creator */}
        <div className="quick-chunk-creator">
          <h4>Save a chunk — {activeVideo.title}</h4>
          <div className="quick-chunk-inputs">
            <div className="quick-chunk-field">
              <label htmlFor="chunk-start">Start</label>
              <div className="quick-chunk-input-wrap">
                <input
                  id="chunk-start"
                  type="number"
                  inputMode="decimal"
                  step="0.001"
                  min="0"
                  value={newStartSec}
                  onChange={(e) => setNewStartSec(e.target.value)}
                />
                <button
                  type="button"
                  className="btn secondary big-mark big-mark-start"
                  onClick={() => {
                    ytRefs[handRef.current].current?.releaseClip?.()
                    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
                    setNewStartSec(String(t))
                    setStatus('Start marked at ' + formatSec(t) + 's. Keep playing, pause at the end of the bar or line, then Mark end.')
                  }}
                >
                  ● Mark start
                </button>
              </div>
            </div>

            <div className="quick-chunk-field">
              <label htmlFor="chunk-end">End</label>
              <div className="quick-chunk-input-wrap">
                <input
                  id="chunk-end"
                  type="number"
                  inputMode="decimal"
                  step="0.001"
                  min="0"
                  value={newEndSec}
                  onChange={(e) => setNewEndSec(e.target.value)}
                />
                <button
                  type="button"
                  className="btn secondary big-mark big-mark-end"
                  onClick={() => {
                    ytRefs[handRef.current].current?.releaseClip?.()
                    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
                    ytRefs[handRef.current].current?.pause()
                    setNewEndSec(String(t))
                    setStatus('End marked at ' + formatSec(t) + 's. Name it (or leave blank) and tap Save chunk.')
                  }}
                >
                  ■ Mark end
                </button>
              </div>
            </div>

            <div className="quick-chunk-field flex-name">
              <label htmlFor="chunk-name">Name</label>
              <input
                id="chunk-name"
                type="text"
                placeholder={'Line ' + (sections.length + 1) + ', or e.g. Bars 1–2'}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
            </div>

            <button
              type="button"
              className="btn primary save-chunk-btn"
              onClick={handleSaveNewChunk}
              disabled={newStartSec.trim() === '' || newEndSec.trim() === ''}
            >
              Save chunk
            </button>
          </div>
        </div>

        {/* Chunk Selector & Timeline */}
        {loaded && sections.length === 0 ? (
          <div className="cradle-empty">
            <p className="hint">No chunks yet for {activeVideo.title}. Play the video above and use Save chunk!</p>
          </div>
        ) : (
          <>
            <ChunkTimeline
              chunks={timelineItems}
              selectedId={chunk ? chunk.id : null}
              onSelectChunk={(s) => {
                stopRun()
                const idx = sections.findIndex((x) => x.id === s.id)
                if (idx >= 0) {
                  setSelectedIdx(idx)
                  replayChunk(s)
                }
              }}
              onDeleteChunk={(s) => deleteSection(s.id)}
              onUndoDelete={handleUndoDelete}
              onEditChunk={(s) => {
                setEditId(s.id)
                setEditorOpen(true)
              }}
              getPlayer={() => ytRefs[handRef.current].current}
              videoKey={hand}
              mode="single"
              activeRange={currentActiveWindow}
              ariaLabel={`Saved chunks timeline for Cradle Song ${activeVideo.title}`}
            />

            {chunk && (
              <div className="cradle-chunk-summary-bar">
                <p className="hint cradle-chunk-summary">
                  Practising: <strong>{chunk.label}</strong> ({formatSec(chunkWindow(hand)?.startSec ?? 0)}s →{' '}
                  {formatSec(chunkWindow(hand)?.endSec ?? 0)}s)
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Section Editor */}
      {editorOpen && (
        <div ref={editorRef} className="cradle-editor">
          <TimeEditor
            title={'Edit sections for ' + activeVideo.title}
            items={(editId ? sections.filter((x) => x.id === editId) : sections).map((x): EditableItem => {
              const w = windowFor(x, hand)
              return { id: x.id, label: x.label, startSec: w.startSec, endSec: w.endSec }
            })}
            getPlayer={() => ytRefs[handRef.current].current}
            onChange={(id, patch) => {
              const cur = sectionsRef.current.find((x) => x.id === id)
              if (!cur) return
              const h = handRef.current
              const w = windowFor(cur, h)
              const startSec = patch.startSec !== undefined ? roundMs(patch.startSec) : w.startSec
              const endSec = patch.endSec !== undefined ? roundMs(patch.endSec) : w.endSec
              const upd: Partial<PracticeSection> = { youtubeStartSec: startSec, youtubeEndSec: endSec }
              if (cur.handTimings?.[h]) {
                upd.handTimings = { ...cur.handTimings, [h]: { startSec, endSec } }
              }
              updateSection(id, upd)
            }}
            onRename={(id, label) => updateSection(id, { label })}
            onDelete={(id) => deleteSection(id)}
            onAdd={addSection}
            onClose={() => {
              setEditorOpen(false)
              setEditId(null)
            }}
            note={
              seededFrom
                ? 'Using starting template for Cradle Song.'
                : 'Saved sections are specific to the ' + activeVideo.title + ' video template.'
            }
            emptyText={'No sections yet for ' + activeVideo.title + '.'}
          />
          {editId && sections.length > 1 && (
            <button type="button" className="btn secondary te-show-all" onClick={() => setEditId(null)}>
              Show all {sections.length} sections
            </button>
          )}
        </div>
      )}
    </div>
  )
}
