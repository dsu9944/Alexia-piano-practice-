import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { PracticeSection } from '../types'
import {
  getCradleHandPracticeSections,
  savePiecePracticeSections,
} from '../lib/storage'
import {
  cancelLoopCueBeeps,
  scheduleLoopGapBeeps,
  unlockLoopCueAudio,
} from '../lib/loopCue'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'
import { builtInChunks } from '../data/chunkTemplates'

type HandOption = 'lh' | 'rh' | 'both'
type RoutineStep = 'listen' | 'lh' | 'rh' | 'both'

const HANDS: HandOption[] = ['lh', 'rh', 'both']
const STEPS: RoutineStep[] = ['listen', 'lh', 'rh', 'both']

const VIDEOS: Record<HandOption, { title: string; short: string; youtubeId: string; icon: string }> = {
  lh: { title: 'Left Hand', short: 'Left', youtubeId: 'DuzVHuwImXU', icon: '🖐️' },
  rh: { title: 'Right Hand', short: 'Right', youtubeId: 'oqIpwnvFUBU', icon: '✋' },
  both: { title: 'Both Hands', short: 'Both', youtubeId: 'cbGNBYjUS7M', icon: '👐' },
}

const STEP_INFO: Record<RoutineStep, { title: string; icon: string }> = {
  listen: { title: 'Listen', icon: '👂' },
  lh: { title: 'Left Hand', icon: '🖐️' },
  rh: { title: 'Right Hand', icon: '✋' },
  both: { title: 'Both Hands', icon: '👐' },
}

const GAP_MS = 3000
const PROGRESS_KEY = 'alexia-cradle-routine-progress-v1'
const REPEATS_KEY = 'alexia-cradle-repeats-v1'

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

type StepProgress = Partial<Record<RoutineStep, boolean>>

function loadProgress(): Record<string, StepProgress> {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY)
    return raw ? (JSON.parse(raw) as Record<string, StepProgress>) : {}
  } catch {
    return {}
  }
}

function loadRepeats(): 5 | 10 {
  try {
    return localStorage.getItem(REPEATS_KEY) === '10' ? 10 : 5
  } catch {
    return 5
  }
}

interface RunState {
  step: RoutineStep
  hand: HandOption
  startSec: number
  endSec: number
  target: number
  iteration: number
  chunkKey: string
  chunkLabel: string
  sawProgress: boolean
  startedAt: number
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

  const [repeats, setRepeats] = useState<5 | 10>(() => loadRepeats())
  const [progress, setProgress] = useState<Record<string, StepProgress>>(() => loadProgress())

  // Counted loop state
  const [running, setRunning] = useState<RunState | null>(null)
  const [inGap, setInGap] = useState(false)
  const runRef = useRef<RunState | null>(null)
  const pollRef = useRef<number | null>(null)
  const gapRef = useRef<number | null>(null)
  const genRef = useRef(0)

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

  const chunkProgress: StepProgress = (chunk && progress[chunk.key]) || {}

  const saveProgress = (next: Record<string, StepProgress>) => {
    setProgress(next)
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(next))
    } catch {
      /* ignore */
    }
  }

  // ---- counted loop engine ----
  const clearTimers = () => {
    if (pollRef.current != null) {
      window.clearInterval(pollRef.current)
      pollRef.current = null
    }
    if (gapRef.current != null) {
      window.clearTimeout(gapRef.current)
      gapRef.current = null
    }
    cancelLoopCueBeeps()
  }

  const pauseAll = () => {
    for (const h of HANDS) ytRefs[h].current?.stopClip()
  }

  const stopRun = useCallback((message?: string) => {
    genRef.current += 1
    clearTimers()
    pauseAll()
    runRef.current = null
    setRunning(null)
    setInGap(false)
    if (message) setStatus(message)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    return () => {
      genRef.current += 1
      clearTimers()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const finishRun = (run: RunState) => {
    clearTimers()
    ytRefs[run.hand].current?.stopClip()
    runRef.current = null
    setRunning(null)
    setInGap(false)
    const next = {
      ...progress,
      [run.chunkKey]: { ...(progress[run.chunkKey] ?? {}), [run.step]: true },
    }
    saveProgress(next)
    const n = STEPS.find((s) => !next[run.chunkKey][s])
    if (n) {
      setStatus(
        '✓ ' + STEP_INFO[run.step].title + ' done for “' + run.chunkLabel + '”! Next: ' +
          (STEPS.indexOf(n) + 1) + '. ' + STEP_INFO[n].title + ' ' + STEP_INFO[n].icon,
      )
    } else {
      setStatus('🎉 All done for “' + run.chunkLabel + '”! Listen, Left, Right and Both hands finished.')
    }
  }

  const beginIteration = (run: RunState) => {
    const player = ytRefs[run.hand].current
    if (!player) return
    run.sawProgress = false
    run.startedAt = Date.now()
    player.playClip(run.startSec, run.endSec)
    if (pollRef.current != null) window.clearInterval(pollRef.current)
    pollRef.current = window.setInterval(() => {
      const cur = runRef.current
      if (!cur || cur !== run) return
      const p = ytRefs[run.hand].current
      if (!p) return
      const t = p.getCurrentTime()
      if (t > run.startSec + 0.3 && t < run.endSec - 0.05) run.sawProgress = true
      const reachedEnd = t >= run.endSec - 0.12 && (run.sawProgress || t >= run.startSec)
      const stuck = !run.sawProgress && Date.now() - run.startedAt > 20000 && t < run.startSec + 0.3
      if (stuck) {
        stopRun('The video did not start playing. Tap the video’s play button once, then try again.')
        return
      }
      if (!reachedEnd) return
      if (pollRef.current != null) {
        window.clearInterval(pollRef.current)
        pollRef.current = null
      }
      p.stopClip()
      if (run.iteration >= run.target) {
        finishRun(run)
        return
      }
      setInGap(true)
      void scheduleLoopGapBeeps()
      gapRef.current = window.setTimeout(() => {
        gapRef.current = null
        setInGap(false)
        if (runRef.current !== run) return
        run.iteration += 1
        setRunning({ ...run })
        beginIteration(run)
      }, GAP_MS)
    }, 100)
  }

  const startStep = async (step: RoutineStep) => {
    if (!chunk) {
      setStatus('Add chunks first, then select one.')
      return
    }
    stopRun()
    const gen = genRef.current
    const stepHand: HandOption = step === 'listen' ? 'both' : step
    const w = chunkWindow(stepHand)
    if (!w || !(w.endSec > w.startSec + 0.05)) {
      setStatus('Set this chunk’s end after its start.')
      return
    }
    await unlockLoopCueAudio()
    if (gen !== genRef.current) return
    if (handRef.current !== stepHand) {
      setHand(stepHand)
      onHandChange?.(stepHand)
      await new Promise((r) => setTimeout(r, 900))
      if (gen !== genRef.current) return
    }
    const run: RunState = {
      step,
      hand: stepHand,
      startSec: w.startSec,
      endSec: w.endSec,
      target: step === 'listen' ? 1 : repeats,
      iteration: 1,
      chunkKey: chunk.key,
      chunkLabel: chunk.label,
      sawProgress: false,
      startedAt: Date.now(),
    }
    runRef.current = run
    setRunning({ ...run })
    setInGap(false)
    setStatus(
      step === 'listen'
        ? '👂 Listening to “' + chunk.label + '” (Both Hands)'
        : STEP_INFO[step].icon + ' ' + STEP_INFO[step].title + ': “' + chunk.label + '” — ' + repeats + ' times',
    )
    beginIteration(run)
  }

  const chooseRepeats = (n: 5 | 10) => {
    setRepeats(n)
    try {
      localStorage.setItem(REPEATS_KEY, String(n))
    } catch {
      /* ignore */
    }
  }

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
    applySections(sections.filter((s) => s.id !== id))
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

  const resetChunkProgress = () => {
    if (!chunk) return
    const next = { ...progress }
    delete next[chunk.key]
    saveProgress(next)
  }

  const nextStep: RoutineStep | null = STEPS.find((s) => !chunkProgress[s]) ?? null
  const activeVideo = VIDEOS[hand]

  return (
    <div className="cradle-practice card">
      <div className="cradle-header">
        <h2>Listen &amp; practise</h2>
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
              if (runRef.current) stopRun()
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

      {/* MERGED CARD: Chunks & practice */}
      <div className="cradle-merged-card card">
        <div className="cradle-chunk-header">
          <h3>Chunks &amp; practice</h3>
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

        {/* Chunk Selector */}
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

            {mode === 'single' && (
              <div className="cradle-chunk-chips" role="group" aria-label="Chunks">
                {sections.map((s, i) => {
                  const p = progress[s.id] ?? {}
                  const doneCount = STEPS.filter((st) => p[st]).length
                  const isSelected = Math.min(selectedIdx, lastIdx) === i
                  return (
                    <div key={s.id} className={'cradle-chip-item' + (isSelected ? ' is-active' : '')}>
                      <button
                        type="button"
                        className={'cradle-chip' + (isSelected ? ' is-active' : '')}
                        aria-pressed={isSelected}
                        onClick={() => {
                          stopRun()
                          setSelectedIdx(i)
                          replayChunk(s)
                        }}
                      >
                        <span className="cradle-chip-title">{s.label}</span>
                        <span className="cradle-chip-times">
                          ({formatSec(s.youtubeStartSec)}s → {formatSec(s.youtubeEndSec)}s)
                        </span>
                        <span className="cradle-chip-steps" aria-label={doneCount + ' of 4 steps done'}>
                          {STEPS.map((st) => (
                            <span key={st} className={'cradle-mini-dot' + (p[st] ? ' is-done' : '')} />
                          ))}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn tiny secondary cradle-replay-btn"
                        onClick={() => {
                          stopRun()
                          setSelectedIdx(i)
                          replayChunk(s)
                        }}
                      >
                        ▶ Replay
                      </button>
                    </div>
                  )
                })}
              </div>
            )}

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

        {/* Counted Routine */}
        {chunk && (
          <div className="cradle-routine-block">
            <div className="cradle-routine-head">
              <h4>Practise — {chunk.label}</h4>
              <div className="cradle-repeat-selector" role="group" aria-label="Repeats per hand">
                <span className="cradle-repeat-label">Times each:</span>
                {([5, 10] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={'cradle-repeat-btn' + (repeats === n ? ' is-active' : '')}
                    aria-pressed={repeats === n}
                    disabled={!!running}
                    onClick={() => chooseRepeats(n)}
                  >
                    {n}×
                  </button>
                ))}
              </div>
            </div>

            {running && (
              <div className="cradle-active-banner" data-testid="cradle-counter">
                <div className="cradle-active-info">
                  <span className="cradle-active-title">
                    {STEP_INFO[running.step].icon}{' '}
                    {running.step === 'listen' ? 'Listening (Both Hands)' : STEP_INFO[running.step].title}
                  </span>
                  <span className="cradle-active-counter">
                    {running.step === 'listen' ? 'Listen once' : running.iteration + ' of ' + running.target}
                  </span>
                </div>
                {running.step !== 'listen' && (
                  <div className="cradle-dots" aria-hidden="true">
                    {Array.from({ length: running.target }).map((_, i) => (
                      <span
                        key={i}
                        className={
                          'cradle-dot' +
                          (i < running.iteration - 1 ? ' is-done' : '') +
                          (i === running.iteration - 1 ? ' is-current' : '')
                        }
                      />
                    ))}
                  </div>
                )}
                {inGap && <p className="cradle-gap-status">🔔 Get ready… next one soon</p>}
                <button type="button" className="btn danger cradle-stop-btn" onClick={() => stopRun('Stopped.')}>
                  ⏹ Stop
                </button>
              </div>
            )}

            <ol className="cradle-steps-grid">
              {STEPS.map((st, i) => {
                const done = !!chunkProgress[st]
                const isNext = nextStep === st
                const isActive = running?.step === st
                return (
                  <li
                    key={st}
                    className={
                      'cradle-step-card' + (done ? ' is-complete' : '') + (isActive ? ' is-active' : '') +
                      (isNext && !running ? ' is-next' : '')
                    }
                    data-step={st}
                  >
                    <div className="cradle-step-top">
                      <span className="cradle-step-badge">Step {i + 1}</span>
                      {done && <span className="cradle-tick">✓ Done</span>}
                    </div>
                    <h4>
                      <span aria-hidden="true">{STEP_INFO[st].icon}</span> {STEP_INFO[st].title}
                    </h4>
                    <p className="hint">
                      {st === 'listen' ? 'Listen once (Both Hands video).' : 'Play along ' + repeats + ' times.'}
                    </p>
                    <button
                      type="button"
                      className={'btn ' + (isNext ? 'primary' : 'secondary') + ' cradle-step-btn'}
                      disabled={!!running}
                      onClick={() => void startStep(st)}
                    >
                      ▶ {st === 'listen' ? 'Listen' : done ? 'Again' : 'Start'}
                    </button>
                  </li>
                )
              })}
            </ol>
            {STEPS.some((s) => chunkProgress[s]) && (
              <button type="button" className="btn tiny ghost cradle-reset" onClick={resetChunkProgress} disabled={!!running}>
                Reset ticks for this chunk
              </button>
            )}
          </div>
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
