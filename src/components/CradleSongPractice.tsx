import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { PracticeSection } from '../types'
import {
  getCradleHandPracticeSections,
  savePiecePracticeSections,
} from '../lib/storage'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import { builtInChunks } from '../data/chunkTemplates'
import { ChunkTimeline, type TimelineChunkItem } from './ChunkTimeline'

type HandOption = 'lh' | 'rh' | 'both'

const HANDS: HandOption[] = ['lh', 'rh', 'both']

const VIDEOS: Record<HandOption, { title: string; short: string; youtubeId: string; icon: string }> = {
  lh: { title: 'Left Hand', short: 'Left', youtubeId: 'DuzVHuwImXU', icon: '🖐️' },
  rh: { title: 'Right Hand', short: 'Right', youtubeId: 'oqIpwnvFUBU', icon: '✋' },
  both: { title: 'Both Hands', short: 'Both', youtubeId: 'cbGNBYjUS7M', icon: '👐' },
}

function round1(n: number): number {
  return Math.round(n * 10) / 10
}

function formatSec(n: number): string {
  if (!Number.isFinite(n)) return '0.0'
  return round1(n).toFixed(1)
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
      setHand(selectedHand)
    }
  }, [selectedHand])

  const [sections, setSections] = useState<PracticeSection[]>([])
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const [loaded, setLoaded] = useState(false)
  const [seededFrom, setSeededFrom] = useState<string | null>(null)
  const removedRef = useRef<Record<HandOption, string[]>>({ lh: [], rh: [], both: [] })
  const [status, setStatus] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)

  // Quick Chunk Creator fields
  const [newStartSec, setNewStartSec] = useState('')
  const [newEndSec, setNewEndSec] = useState('')
  const [newName, setNewName] = useState('')

  // Chunk choice: single section, range, or whole song
  const [mode, setMode] = useState<'single' | 'range' | 'whole'>('single')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [rangeFrom, setRangeFrom] = useState(0)
  const [rangeTo, setRangeTo] = useState(1)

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
    setSections(next)
    void persistSectionsForHand(next, hand, true)
  }

  // ---- chunk window ----
  const lastIdx = Math.max(0, sections.length - 1)
  const chunk = (() => {
    if (sections.length === 0) return null
    let a = 0
    let b = lastIdx
    if (mode === 'single') {
      a = b = Math.min(selectedIdx, lastIdx)
    } else if (mode === 'range') {
      a = Math.min(Math.min(rangeFrom, lastIdx), Math.min(rangeTo, lastIdx))
      b = Math.max(Math.min(rangeFrom, lastIdx), Math.min(rangeTo, lastIdx))
    }
    const first = sections[a]
    const last = sections[b]
    if (!first || !last) return null
    const label =
      mode === 'whole'
        ? 'Whole song'
        : a === b
          ? first.label
          : first.label + ' → ' + last.label
    const key = mode === 'whole' ? 'whole' : a === b ? first.id : 'range-' + first.id + '-' + last.id
    return { a, b, first, last, label, key }
  })()

  const chunkWindow = (h: HandOption) => {
    if (!chunk) return null
    return { startSec: windowFor(chunk.first, h).startSec, endSec: windowFor(chunk.last, h).endSec }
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
    const next = sections.map((s) => (s.id === id ? { ...s, ...patch } : s))
    applySections(next)
  }

  const deleteSection = (id: string) => {
    stopRun()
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

  const markYt = (id: string, which: 'start' | 'end') => {
    const idx = sections.findIndex((s) => s.id === id)
    if (idx < 0) return
    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
    if (which === 'start') {
      updateSection(id, { youtubeStartSec: t, youtubeEndSec: Math.max(sections[idx].youtubeEndSec, t + 0.5) })
    } else {
      updateSection(id, { youtubeEndSec: Math.max(t, sections[idx].youtubeStartSec + 0.5) })
    }
    setStatus('Marked ' + which + ' at ' + formatSec(t) + 's (' + VIDEOS[handRef.current].title + ' video).')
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
            onClick={() => setEditorOpen((v) => !v)}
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
                  step="0.1"
                  min="0"
                  value={newStartSec}
                  onChange={(e) => setNewStartSec(e.target.value)}
                />
                <button
                  type="button"
                  className="btn secondary tiny"
                  onClick={() => {
                    ytRefs[handRef.current].current?.releaseClip?.()
                    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
                    setNewStartSec(String(t))
                    setStatus('Start marked at ' + formatSec(t) + 's. Keep playing, pause at the end of the bar or line, then Mark end.')
                  }}
                >
                  Mark start
                </button>
              </div>
            </div>

            <div className="quick-chunk-field">
              <label htmlFor="chunk-end">End</label>
              <div className="quick-chunk-input-wrap">
                <input
                  id="chunk-end"
                  type="number"
                  step="0.1"
                  min="0"
                  value={newEndSec}
                  onChange={(e) => setNewEndSec(e.target.value)}
                />
                <button
                  type="button"
                  className="btn secondary tiny"
                  onClick={() => {
                    ytRefs[handRef.current].current?.releaseClip?.()
                    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
                    ytRefs[handRef.current].current?.pause()
                    setNewEndSec(String(t))
                    setStatus('End marked at ' + formatSec(t) + 's. Name it (or leave blank) and tap Save chunk.')
                  }}
                >
                  Mark end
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
            <div className="cradle-mode-buttons" role="group" aria-label="Chunk type">
              {(
                [
                  ['single', 'One chunk'],
                  ['range', '🔗 Join chunks'],
                  ['whole', '🎵 Whole song'],
                ] as const
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  className={'btn tiny ' + (mode === m ? 'primary' : 'ghost')}
                  aria-pressed={mode === m}
                  onClick={() => {
                    stopRun()
                    setMode(m)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>

            {mode === 'range' && (
              <div className="cradle-range-picker">
                <label>
                  From
                  <select
                    className="piece-select cradle-select-sm"
                    value={Math.min(rangeFrom, lastIdx)}
                    onChange={(e) => {
                      stopRun()
                      setRangeFrom(Number(e.target.value))
                    }}
                  >
                    {sections.map((s, i) => (
                      <option key={s.id} value={i}>{s.label}</option>
                    ))}
                  </select>
                </label>
                <label>
                  To
                  <select
                    className="piece-select cradle-select-sm"
                    value={Math.min(rangeTo, lastIdx)}
                    onChange={(e) => {
                      stopRun()
                      setRangeTo(Number(e.target.value))
                    }}
                  >
                    {sections.map((s, i) => (
                      <option key={s.id} value={i}>{s.label}</option>
                    ))}
                  </select>
                </label>
              </div>
            )}

            <ChunkTimeline
              chunks={timelineItems}
              selectedId={chunk ? (mode === 'single' ? chunk.first.id : null) : null}
              onSelectChunk={(s) => {
                stopRun()
                const idx = sections.findIndex((x) => x.id === s.id)
                if (idx >= 0) {
                  setSelectedIdx(idx)
                  setMode('single')
                  replayChunk(s)
                }
              }}
              onDeleteChunk={(s) => deleteSection(s.id)}
              onUndoDelete={handleUndoDelete}
              getPlayer={() => ytRefs[handRef.current].current}
              videoKey={hand}
              mode={mode}
              activeRange={currentActiveWindow}
              ariaLabel={`Saved chunks timeline for Cradle Song ${activeVideo.title}`}
            />

            {chunk && (
              <div className="cradle-chunk-summary-bar">
                <p className="hint cradle-chunk-summary">
                  Practising: <strong>{chunk.label}</strong> ({formatSec(chunkWindow(hand)?.startSec ?? 0)}s →{' '}
                  {formatSec(chunkWindow(hand)?.endSec ?? 0)}s)
                </p>
                <button
                  type="button"
                  className="btn secondary tiny cradle-replay-main"
                  onClick={() => {
                    const w = chunkWindow(hand)
                    if (w) {
                      stopRun()
                      ytRefs[hand].current?.playClip(w.startSec, w.endSec)
                    }
                  }}
                >
                  ▶ Replay chunk
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Section Editor */}
      {editorOpen && (
        <div className="cradle-editor card">
          <h3>Edit sections for {activeVideo.title}</h3>
          <p className="hint">
            Saved sections are specific to the {activeVideo.title} video template.
          </p>
          <div className="section-toolbar">
            <button type="button" className="btn primary" onClick={addSection}>
              + Add section
            </button>
            {seededFrom && (
              <span className="hint inline-hint">Using starting template for Cradle Song.</span>
            )}
          </div>
          {sections.length === 0 ? (
            <p className="hint">No sections yet.</p>
          ) : (
            <ul className="section-edit-list">
              {sections.map((s) => (
                <li key={s.id} className="section-edit-card">
                  <div className="section-edit-top">
                    <label className="section-label-field">
                      <span className="sr-only">Name</span>
                      <input
                        type="text"
                        value={s.label}
                        onChange={(e) => updateSection(s.id, { label: e.target.value })}
                        aria-label="Section name"
                      />
                    </label>
                    <button type="button" className="btn tiny secondary" onClick={() => replayChunk(s)}>
                      ▶ Play
                    </button>
                    <button
                      type="button"
                      className="btn tiny ghost cradle-editor-delete"
                      aria-label={'Delete ' + s.label}
                      onClick={() => deleteSection(s.id)}
                    >
                      ✕
                    </button>
                  </div>
                  <div className="time-inputs">
                    <label>
                      Start (sec)
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        min="0"
                        value={s.youtubeStartSec}
                        aria-label={s.label + ' start seconds'}
                        onChange={(e) => updateSection(s.id, { youtubeStartSec: round1(Math.max(0, Number(e.target.value) || 0)) })}
                      />
                      <button type="button" className="btn micro secondary cradle-editor-mark" onClick={() => markYt(s.id, 'start')}>
                        Mark start
                      </button>
                    </label>
                    <label>
                      End (sec)
                      <input
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        min="0"
                        value={s.youtubeEndSec}
                        aria-label={s.label + ' end seconds'}
                        onChange={(e) => updateSection(s.id, { youtubeEndSec: round1(Math.max(0, Number(e.target.value) || 0)) })}
                      />
                      <button type="button" className="btn micro secondary cradle-editor-mark" onClick={() => markYt(s.id, 'end')}>
                        Mark end
                      </button>
                    </label>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
