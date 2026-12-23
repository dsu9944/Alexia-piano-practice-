import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { PracticeSection } from '../types'
import {
  CRADLE_SONG_ID,
  getCradlePracticeSections,
  savePiecePracticeSections,
} from '../lib/storage'
import {
  cancelLoopCueBeeps,
  scheduleLoopGapBeeps,
  unlockLoopCueAudio,
} from '../lib/loopCue'
import { YouTubePlayer, type YouTubePlayerHandle } from './YouTubePlayer'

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

/** Pause between counted repeats (same as the existing section Loop). */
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

/** Same continuity rule as Practice sections: section i>0 starts at previous end. */
function makeContinuous(sections: PracticeSection[]): PracticeSection[] {
  if (sections.length === 0) return sections
  const next = sections.map((s) => ({ ...s }))
  for (let i = 1; i < next.length; i++) {
    next[i].youtubeStartSec = next[i - 1].youtubeEndSec
    if (next[i].youtubeEndSec <= next[i].youtubeStartSec + 0.05) {
      next[i].youtubeEndSec = round1(next[i].youtubeStartSec + 20)
    }
  }
  return next
}

/**
 * Window for a section on a given hand video. Uses optional per-hand timings when present
 * (reserved for later alignment of the three videos); otherwise the shared seconds.
 */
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

export function CradleSongPractice() {
  const lhRef = useRef<YouTubePlayerHandle | null>(null)
  const rhRef = useRef<YouTubePlayerHandle | null>(null)
  const bothRef = useRef<YouTubePlayerHandle | null>(null)
  const ytRefs: Record<HandOption, MutableRefObject<YouTubePlayerHandle | null>> = {
    lh: lhRef,
    rh: rhRef,
    both: bothRef,
  }

  const [hand, setHand] = useState<HandOption>('both')
  const handRef = useRef(hand)
  handRef.current = hand

  const [sections, setSections] = useState<PracticeSection[]>([])
  const sectionsRef = useRef(sections)
  sectionsRef.current = sections
  const [loaded, setLoaded] = useState(false)
  const [seededFrom, setSeededFrom] = useState<string | null>(null)
  const [savedJson, setSavedJson] = useState('[]')
  const [status, setStatus] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)

  // Chunk choice: one section, a range of neighbouring sections, or the whole song.
  const [mode, setMode] = useState<'single' | 'range' | 'whole'>('single')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [rangeFrom, setRangeFrom] = useState(0)
  const [rangeTo, setRangeTo] = useState(1)

  const [repeats, setRepeats] = useState<5 | 10>(() => loadRepeats())
  const [progress, setProgress] = useState<Record<string, StepProgress>>(() => loadProgress())

  // Counted loop state (UI)
  const [running, setRunning] = useState<RunState | null>(null)
  const [inGap, setInGap] = useState(false)
  const runRef = useRef<RunState | null>(null)
  const pollRef = useRef<number | null>(null)
  const gapRef = useRef<number | null>(null)
  const genRef = useRef(0)

  // ---- load shared sections ----
  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const { row, seededFrom: from } = await getCradlePracticeSections()
        if (cancelled) return
        const list = makeContinuous(row?.sections ?? [])
        setSections(list)
        setSeededFrom(from)
        setSavedJson(from ? '' : JSON.stringify(list))
      } catch (err) {
        console.error(err)
        if (!cancelled) setStatus('Could not load Cradle Song sections.')
      } finally {
        if (!cancelled) setLoaded(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const persistSections = useCallback(async (list: PracticeSection[], quiet = false) => {
    try {
      await savePiecePracticeSections({
        pieceId: CRADLE_SONG_ID,
        sections: list,
        updatedAt: Date.now(),
      })
      setSavedJson(JSON.stringify(list))
      setSeededFrom(null)
      if (!quiet) setStatus('Sections saved for Cradle Song (shared by all three videos).')
    } catch (err) {
      console.error(err)
      setStatus('Could not save sections.')
    }
  }, [])

  const applySections = (next: PracticeSection[]) => {
    const continuous = makeContinuous(next)
    setSections(continuous)
    void persistSections(continuous, true)
  }

  const dirty = loaded && JSON.stringify(sections) !== savedJson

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
    // Same rule as the orange next-step outline: the first unfinished step in the
    // practice order Listen → Left Hand → Right Hand → Both Hands.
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
      // Safety: if playback never advances (video blocked), don't hang forever.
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
      setStatus('Add sections first (Edit sections), then choose a chunk.')
      return
    }
    stopRun()
    const gen = genRef.current
    const stepHand: HandOption = step === 'listen' ? 'both' : step
    const w = chunkWindow(stepHand)
    if (!w || !(w.endSec > w.startSec + 0.05)) {
      setStatus('Set this chunk’s end after its start in Edit sections.')
      return
    }
    // Unlock audio inside the tap (Safari), then switch to the right video.
    await unlockLoopCueAudio()
    if (gen !== genRef.current) return
    if (handRef.current !== stepHand) {
      setHand(stepHand)
      // Give the player a moment to cue the other video.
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
    const idx = sections.findIndex((s) => s.id === id)
    if (idx < 0) return
    const next = sections.map((s) => (s.id === id ? { ...s, ...patch } : s))
    if (idx > 0 && patch.youtubeStartSec !== undefined) {
      next[idx] = { ...next[idx], youtubeStartSec: next[idx - 1].youtubeEndSec }
    }
    applySections(next)
  }

  const deleteSection = (id: string) => {
    stopRun()
    applySections(sections.filter((s) => s.id !== id))
  }

  const markYt = (id: string, which: 'start' | 'end') => {
    const idx = sections.findIndex((s) => s.id === id)
    if (idx < 0) return
    const t = round1(ytRefs[handRef.current].current?.getCurrentTime() ?? 0)
    if (which === 'start') {
      if (idx > 0) {
        setStatus('Start is locked to the previous section’s end.')
        return
      }
      updateSection(id, { youtubeStartSec: t, youtubeEndSec: Math.max(sections[idx].youtubeEndSec, t + 0.5) })
    } else {
      updateSection(id, { youtubeEndSec: Math.max(t, sections[idx].youtubeStartSec + 0.5) })
    }
    setStatus('Marked ' + which + ' at ' + formatSec(t) + 's (' + VIDEOS[handRef.current].title + ' video).')
  }

  const playSectionOnce = (s: PracticeSection) => {
    stopRun()
    const w = windowFor(s, handRef.current)
    ytRefs[handRef.current].current?.playClip(w.startSec, w.endSec)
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
        <h2>Cradle Song Practice</h2>
        <p className="hint">
          Pick a chunk, then: 1 Listen 👂 → 2 Left hand 🖐️ → 3 Right hand ✋ → 4 Both hands 👐.
          Each hand plays 5 or 10 times and stops by itself.
        </p>
      </div>

      {status && (
        <p className="section-status cradle-status" role="status">
          {status}
        </p>
      )}

      {/* Hand video switcher */}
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
            }}
          >
            <span className="cradle-hand-icon" aria-hidden="true">{VIDEOS[h].icon}</span>
            <span className="cradle-hand-title">{VIDEOS[h].title}</span>
          </button>
        ))}
      </div>

      {/* All three players stay mounted (stacked) so switching hands is instant and reliable. */}
      <div className="cradle-video-stack">
        {HANDS.map((h) => (
          <div
            key={h}
            className={'cradle-video' + (hand === h ? ' is-active' : '')}
            aria-hidden={hand !== h}
            data-video={h}
            data-youtube-id={VIDEOS[h].youtubeId}
          >
            <YouTubePlayer ref={ytRefs[h]} youtubeId={VIDEOS[h].youtubeId} title={'Cradle Song — ' + VIDEOS[h].title}
              hint="Use Play / Pause / Skip to find a bit, then open Edit sections below and use Mark start/end." />
          </div>
        ))}
      </div>
      <p className="hint cradle-video-label">Showing: {activeVideo.title} video</p>

      {/* Chunk picker */}
      <div className="cradle-chunk-picker card">
        <div className="cradle-chunk-header">
          <h3>1. Choose a chunk</h3>
          <button
            type="button"
            className="btn tiny ghost"
            aria-expanded={editorOpen}
            onClick={() => setEditorOpen((v) => !v)}
          >
            {editorOpen ? 'Hide section editor' : '⚙️ Edit sections'}
          </button>
        </div>

        {loaded && sections.length === 0 ? (
          <div className="cradle-empty">
            <p className="hint">No sections yet. Add chunks (a bar or a line each) in the section editor.</p>
            <button type="button" className="btn primary" onClick={() => { setEditorOpen(true); addSection() }}>
              + Add section
            </button>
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
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className={'cradle-chip' + (Math.min(selectedIdx, lastIdx) === i ? ' is-active' : '')}
                      aria-pressed={Math.min(selectedIdx, lastIdx) === i}
                      onClick={() => {
                        stopRun()
                        setSelectedIdx(i)
                      }}
                    >
                      <span>{s.label}</span>
                      <span className="cradle-chip-steps" aria-label={doneCount + ' of 4 steps done'}>
                        {STEPS.map((st) => (
                          <span key={st} className={'cradle-mini-dot' + (p[st] ? ' is-done' : '')} />
                        ))}
                      </span>
                    </button>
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
              <p className="hint cradle-chunk-summary">
                Practising: <strong>{chunk.label}</strong> ({formatSec(chunkWindow(hand)?.startSec ?? 0)}s →{' '}
                {formatSec(chunkWindow(hand)?.endSec ?? 0)}s)
              </p>
            )}
          </>
        )}
      </div>

      {/* Routine */}
      {chunk && (
        <div className="cradle-routine-card card">
          <div className="cradle-routine-head">
            <h3>2. Practise — {chunk.label}</h3>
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

      {/* Section editor */}
      {editorOpen && (
        <div className="cradle-editor card">
          <h3>Edit sections (chunks)</h3>
          <p className="hint">
            Sections are shared by the Left, Right and Both Hands videos. Play the video above to the right
            spot, then Mark start/end. Each section starts where the previous one ended. Changes save
            automatically.
          </p>
          <div className="section-toolbar">
            <button type="button" className="btn primary" onClick={addSection}>
              + Add section
            </button>
            <button
              type="button"
              className={'btn ' + (dirty ? 'secondary' : 'ghost')}
              onClick={() => void persistSections(sectionsRef.current)}
              disabled={sections.length === 0 && !dirty}
            >
              Save sections
            </button>
            {seededFrom && (
              <span className="hint inline-hint">Using sections saved earlier for Cradle Song.</span>
            )}
          </div>
          {sections.length === 0 ? (
            <p className="hint">No sections yet.</p>
          ) : (
            <ul className="section-edit-list">
              {sections.map((s, idx) => {
                const locked = idx > 0
                return (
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
                      <button type="button" className="btn tiny secondary" onClick={() => playSectionOnce(s)}>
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
                        {locked && <span className="locked-hint">← prev</span>}
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          min="0"
                          value={s.youtubeStartSec}
                          readOnly={locked}
                          className={locked ? 'input-readonly' : undefined}
                          aria-label={s.label + ' start seconds'}
                          onChange={(e) => updateSection(s.id, { youtubeStartSec: round1(Math.max(0, Number(e.target.value) || 0)) })}
                        />
                        {!locked && (
                          <button type="button" className="btn micro secondary cradle-editor-mark" onClick={() => markYt(s.id, 'start')}>
                            Mark start
                          </button>
                        )}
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
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
