import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { fmtMs, parseSec, roundMs } from '../lib/timeFmt'

/** Minimal player controls the editor needs (YouTube player or Alexia's take player). */
export interface EditorPlayer {
  getCurrentTime: () => number
  getDuration?: () => number
  pause: () => void
  playClip: (startSec: number, endSec: number) => unknown
  releaseClip?: () => void
}

export interface EditableItem {
  id: string
  label: string
  startSec: number
  endSec: number
  /** Start is fixed by the previous section's end (old practice-sections rule). */
  startLocked?: boolean
  disabled?: boolean
}

interface Props {
  title: string
  items: EditableItem[]
  getPlayer: () => EditorPlayer | null
  onChange: (id: string, patch: { startSec?: number; endSec?: number }) => void
  onRename?: (id: string, label: string) => void
  onDelete?: (id: string) => void
  onAdd?: () => void
  onClose?: () => void
  emptyText?: string
  note?: string
}

type Which = 'start' | 'end'

const STEPS = [0.01, 0.05, 0.1]
const STEP_KEY = 'alexia-piano-edit-step'
/** Seconds of context shown on each side of the section on the timeline. */
const PAD_SEC = 2
/** Loop window around the selected handle. */
const WINDOW_SEC = 1
const MIN_GAP = 0.011

function loadStep(): number {
  try {
    const v = Number(localStorage.getItem(STEP_KEY))
    if (STEPS.includes(v)) return v
  } catch {
    /* ignore */
  }
  return 0.05
}

function stepLabel(s: number): string {
  return `${Math.round(s * 1000)}ms`
}

function TimeInput({
  value,
  ariaLabel,
  onCommit,
  onDone,
}: {
  value: number
  ariaLabel: string
  onCommit: (v: number) => void
  onDone: () => void
}) {
  const [draft, setDraft] = useState(fmtMs(value))
  const commit = () => {
    const n = parseSec(draft)
    if (n != null && roundMs(Math.max(0, n)) !== roundMs(value)) onCommit(roundMs(Math.max(0, n)))
    onDone()
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      className="te-input te2-type"
      value={draft}
      autoFocus
      aria-label={ariaLabel}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          onDone()
        }
      }}
    />
  )
}

interface DragState {
  id: string
  which: Which
  pointerId: number
  lo: number
  hi: number
  left: number
  width: number
}

/**
 * Compact section timestamp editor: a timeline with draggable start/end handles,
 * one pair of nudge arrows for the selected handle, a step switch, a loop toggle
 * and a Mark button. Times are stored to the millisecond.
 */
export function TimeEditor({
  title,
  items,
  getPlayer,
  onChange,
  onRename,
  onDelete,
  onAdd,
  onClose,
  emptyText = 'No lines or bars saved yet.',
  note,
}: Props) {
  const [msg, setMsg] = useState<string | null>(null)
  const [now, setNow] = useState(0)
  const [step, setStep] = useState<number>(loadStep)
  const [sel, setSel] = useState<Record<string, Which>>({})
  const [typing, setTyping] = useState<{ id: string; which: Which } | null>(null)
  const [loopId, setLoopId] = useState<string | null>(null)
  const [, forceTick] = useState(0)

  const getPlayerRef = useRef(getPlayer)
  getPlayerRef.current = getPlayer
  const itemsRef = useRef(items)
  itemsRef.current = items
  const selRef = useRef(sel)
  selRef.current = sel
  const loopRef = useRef(loopId)
  loopRef.current = loopId
  const dragRef = useRef<DragState | null>(null)
  const frozenView = useRef<Record<string, { lo: number; hi: number }>>({})

  useEffect(() => {
    const read = () => {
      try {
        const t = getPlayerRef.current()?.getCurrentTime() ?? 0
        if (Number.isFinite(t)) setNow((p) => (Math.abs(p - t) > 0.005 ? t : p))
      } catch {
        /* not ready */
      }
    }
    const id = window.setInterval(read, 60)
    return () => window.clearInterval(id)
  }, [])

  const duration = () => {
    try {
      const d = getPlayerRef.current()?.getDuration?.() ?? 0
      return Number.isFinite(d) && d > 0 ? d : Number.POSITIVE_INFINITY
    } catch {
      return Number.POSITIVE_INFINITY
    }
  }

  const selectedOf = (it: EditableItem): Which => {
    if (it.startLocked) return 'end'
    return sel[it.id] ?? 'end'
  }
  const selectedOfRef = (it: EditableItem): Which => {
    if (it.startLocked) return 'end'
    return selRef.current[it.id] ?? 'end'
  }

  const select = (it: EditableItem, which: Which) => {
    if (which === 'start' && it.startLocked) return
    setSel((p) => (p[it.id] === which ? p : { ...p, [it.id]: which }))
  }

  const chooseStep = (s: number) => {
    setStep(s)
    try {
      localStorage.setItem(STEP_KEY, String(s))
    } catch {
      /* ignore */
    }
  }

  /** Loop window: ~1s after the start, or the last ~1s before the end. */
  const loopWindow = (it: EditableItem, which: Which): { from: number; to: number } => {
    if (which === 'start') return { from: it.startSec, to: Math.min(it.endSec, it.startSec + WINDOW_SEC) }
    return { from: Math.max(it.startSec, it.endSec - WINDOW_SEC), to: it.endSec }
  }

  // Loop: replay the short window around the selected handle. Each new repeat reads the
  // latest saved times and the currently selected handle, so drags, nudges and marks are
  // heard on the next repeat without stopping.
  useEffect(() => {
    if (!loopId) return
    let cancelled = false
    let clipFrom = 0
    let clipTo = 0
    let startedAt = 0
    let lastT = -1
    let stillTicks = 0

    const begin = () => {
      const p = getPlayerRef.current()
      const it = itemsRef.current.find((x) => x.id === loopId)
      if (!p || !it) return
      const w = loopWindow(it, selectedOfRef(it))
      clipFrom = w.from
      clipTo = Math.max(w.to, w.from + 0.15)
      startedAt = Date.now()
      lastT = -1
      stillTicks = 0
      try {
        p.playClip(clipFrom, clipTo)
      } catch {
        /* ignore */
      }
    }

    const tick = () => {
      if (cancelled) return
      const p = getPlayerRef.current()
      if (!p) return
      let t = 0
      try {
        t = p.getCurrentTime()
      } catch {
        return
      }
      const elapsed = (Date.now() - startedAt) / 1000
      if (elapsed < 0.25) return
      if (Math.abs(t - lastT) < 0.0005) stillTicks++
      else stillTicks = 0
      lastT = t
      const reachedEnd = t >= clipTo - 0.015
      const stopped = stillTicks >= 5 && elapsed > 0.4
      const overdue = elapsed > clipTo - clipFrom + 2.5
      if (reachedEnd || stopped || overdue) begin()
    }
    begin()
    const timer = window.setInterval(tick, 30)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loopId])

  const stopLoop = (pause = true) => {
    if (loopRef.current) setLoopId(null)
    if (pause) {
      try {
        getPlayerRef.current()?.pause()
      } catch {
        /* ignore */
      }
    }
  }

  useEffect(() => {
    return () => {
      if (loopRef.current) {
        try {
          getPlayerRef.current()?.pause()
        } catch {
          /* ignore */
        }
      }
    }
  }, [])

  const toggleLoop = (it: EditableItem) => {
    if (loopId === it.id) {
      stopLoop()
      return
    }
    setLoopId(it.id)
  }

  const setStart = (it: EditableItem, v: number): number | null => {
    if (it.startLocked) return null
    const s = roundMs(Math.max(0, Math.min(v, duration())))
    if (s >= it.endSec - 0.01) {
      setMsg(`Start must be before the end (${fmtMs(it.endSec)}).`)
      return null
    }
    if (s !== roundMs(it.startSec)) onChange(it.id, { startSec: s })
    setMsg(null)
    return s
  }
  const setEnd = (it: EditableItem, v: number): number | null => {
    const e = roundMs(Math.max(0, Math.min(v, duration())))
    if (e <= it.startSec + 0.01) {
      setMsg(`End must be after the start (${fmtMs(it.startSec)}).`)
      return null
    }
    if (e !== roundMs(it.endSec)) onChange(it.id, { endSec: e })
    setMsg(null)
    return e
  }
  const setWhich = (it: EditableItem, which: Which, v: number) => (which === 'start' ? setStart(it, v) : setEnd(it, v))

  const nudge = (it: EditableItem, dir: -1 | 1) => {
    const which = selectedOf(it)
    const cur = which === 'start' ? it.startSec : it.endSec
    setWhich(it, which, roundMs(cur + dir * step))
  }

  const mark = (it: EditableItem) => {
    const which = selectedOf(it)
    getPlayerRef.current()?.releaseClip?.()
    const t = roundMs(Math.max(0, getPlayerRef.current()?.getCurrentTime() ?? 0))
    // releaseClip only forgets the clip limit; if looping, the loop keeps running and the
    // new point is used on the next repeat. Re-arm the clip so it still stops at the window end.
    const r = setWhich(it, which, t)
    if (r != null && loopRef.current === it.id) {
      // keep looping: nothing to do, next repeat reads the new time
    }
  }

  // ---- timeline geometry ----
  const viewFor = (it: EditableItem) => {
    const frozen = frozenView.current[it.id]
    if (frozen && dragRef.current?.id === it.id) return frozen
    const lo = Math.max(0, it.startSec - PAD_SEC)
    const d = duration()
    const hi = Math.min(d, it.endSec + PAD_SEC)
    return { lo, hi: Math.max(hi, lo + 0.5) }
  }

  const onHandleDown = (e: ReactPointerEvent<HTMLDivElement>, it: EditableItem, which: Which) => {
    if (it.disabled) return
    if (which === 'start' && it.startLocked) return
    e.preventDefault()
    e.stopPropagation()
    select(it, which)
    const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect()
    const v = viewFor(it)
    frozenView.current[it.id] = v
    dragRef.current = {
      id: it.id,
      which,
      pointerId: e.pointerId,
      lo: v.lo,
      hi: v.hi,
      left: track.left,
      width: track.width,
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* ignore */
    }
    forceTick((n) => n + 1)
  }

  const onHandleMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    e.preventDefault()
    const it = itemsRef.current.find((x) => x.id === d.id)
    if (!it || d.width <= 0) return
    const frac = Math.max(0, Math.min(1, (e.clientX - d.left) / d.width))
    let t = roundMs(d.lo + frac * (d.hi - d.lo))
    if (d.which === 'start') t = Math.min(t, roundMs(it.endSec - MIN_GAP))
    else t = Math.max(t, roundMs(it.startSec + MIN_GAP))
    setWhich(it, d.which, t)
  }

  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    delete frozenView.current[d.id]
    forceTick((n) => n + 1)
  }

  const pct = (t: number, v: { lo: number; hi: number }) =>
    Math.max(0, Math.min(100, ((t - v.lo) / (v.hi - v.lo)) * 100))

  return (
    <div className="time-editor card" data-testid="time-editor">
      <div className="te-head">
        <h3>{title}</h3>
        {onClose && (
          <button
            type="button"
            className="btn tiny secondary te2-done"
            onClick={() => {
              stopLoop()
              onClose()
            }}
          >
            Done
          </button>
        )}
      </div>
      {onAdd && (
        <div className="section-toolbar">
          <button type="button" className="btn secondary" onClick={onAdd}>
            + Add section
          </button>
        </div>
      )}
      {note && <p className="hint">{note}</p>}
      {msg && (
        <p className="section-status te2-msg" role="status">
          {msg}
        </p>
      )}
      {items.length === 0 ? (
        <p className="hint">{emptyText}</p>
      ) : (
        <ul className="section-edit-list te-list">
          {items.map((it) => {
            const selected = selectedOf(it)
            const looping = loopId === it.id
            const v = viewFor(it)
            const startPct = pct(it.startSec, v)
            const endPct = pct(it.endSec, v)
            const headPct = pct(now, v)
            const showHead = now >= v.lo - 0.001 && now <= v.hi + 0.001
            const dis = !!it.disabled
            return (
              <li key={it.id} className="section-edit-card te-card te2-card" data-edit-id={it.id}>
                <div className="section-edit-top te2-top">
                  {onRename ? (
                    <label className="section-label-field">
                      <span className="sr-only">Name</span>
                      <input
                        type="text"
                        value={it.label}
                        onChange={(e) => onRename(it.id, e.target.value)}
                        aria-label={`${it.label} name`}
                      />
                    </label>
                  ) : (
                    <strong className="te-name">{it.label}</strong>
                  )}
                  {onDelete && (
                    <button
                      type="button"
                      className="btn tiny ghost cradle-editor-delete"
                      aria-label={`Delete ${it.label}`}
                      onClick={() => onDelete(it.id)}
                    >
                      ✕
                    </button>
                  )}
                </div>

                <div className="te2-times">
                  {(['start', 'end'] as const).map((which) => {
                    const value = which === 'start' ? it.startSec : it.endSec
                    const locked = which === 'start' && !!it.startLocked
                    const isSel = selected === which && !locked
                    const isTyping = typing?.id === it.id && typing.which === which
                    return (
                      <div
                        key={which}
                        className={`te2-time te2-time-${which}` + (isSel ? ' is-selected' : '') + (locked ? ' is-locked' : '')}
                      >
                        <span className="te2-time-name">
                          {which === 'start' ? 'Start' : 'End'}
                          {locked ? ' 🔒' : ''}
                        </span>
                        {isTyping ? (
                          <TimeInput
                            value={value}
                            ariaLabel={`${it.label} ${which} seconds`}
                            onCommit={(n) => setWhich(it, which, n)}
                            onDone={() => setTyping(null)}
                          />
                        ) : (
                          <button
                            type="button"
                            className="te2-time-btn"
                            data-time={which}
                            disabled={dis}
                            aria-pressed={isSel}
                            aria-label={`${it.label} ${which} ${fmtMs(value)}${locked ? ' (locked to previous end)' : ''}`}
                            title={locked ? 'Locked: equals previous section’s end' : 'Tap to type an exact time'}
                            onClick={() => {
                              if (locked) return
                              select(it, which)
                              setTyping({ id: it.id, which })
                            }}
                          >
                            {fmtMs(value)}
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="te2-track-area">
                  <div
                    className="te2-track"
                    onPointerDown={(e) => {
                      // tapping the bar selects the nearer handle
                      if (dis) return
                      const r = e.currentTarget.getBoundingClientRect()
                      const frac = (e.clientX - r.left) / Math.max(1, r.width)
                      const t = v.lo + frac * (v.hi - v.lo)
                      const nearer: Which =
                        !it.startLocked && Math.abs(t - it.startSec) < Math.abs(t - it.endSec) ? 'start' : 'end'
                      select(it, nearer)
                    }}
                  >
                    <div className="te2-range" style={{ left: `${startPct}%`, width: `${Math.max(0, endPct - startPct)}%` }} />
                    {showHead && <div className="te2-playhead" style={{ left: `${headPct}%` }} aria-hidden="true" />}
                    {(['start', 'end'] as const).map((which) => {
                      const locked = which === 'start' && !!it.startLocked
                      const isSel = selected === which && !locked
                      const p = which === 'start' ? startPct : endPct
                      return (
                        <div
                          key={which}
                          role="slider"
                          tabIndex={locked || dis ? -1 : 0}
                          aria-label={`${it.label} ${which} handle`}
                          aria-valuenow={which === 'start' ? it.startSec : it.endSec}
                          aria-disabled={locked || dis}
                          data-handle={which}
                          className={
                            `te2-handle te2-handle-${which}` +
                            (isSel ? ' is-selected' : '') +
                            (locked ? ' is-locked' : '')
                          }
                          style={{ left: `${p}%` }}
                          onPointerDown={(e) => onHandleDown(e, it, which)}
                          onPointerMove={onHandleMove}
                          onPointerUp={onHandleUp}
                          onPointerCancel={onHandleUp}
                          onKeyDown={(e) => {
                            if (locked || dis) return
                            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                              e.preventDefault()
                              select(it, which)
                              const cur = which === 'start' ? it.startSec : it.endSec
                              setWhich(it, which, roundMs(cur + (e.key === 'ArrowLeft' ? -step : step)))
                            }
                          }}
                          onFocus={() => select(it, which)}
                        >
                          <span className="te2-grip" aria-hidden="true" />
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="te2-controls">
                  <button
                    type="button"
                    className="btn secondary te2-arrow te2-arrow-left"
                    disabled={dis}
                    aria-label={`${it.label} ${selected} earlier by ${stepLabel(step)}`}
                    onClick={() => nudge(it, -1)}
                  >
                    ◀
                  </button>
                  <div className="te2-middle">
                    <span className={`te2-selected te2-selected-${selected}`} data-selected={selected}>
                      {selected === 'start' ? 'Start' : 'End'}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn secondary te2-arrow te2-arrow-right"
                    disabled={dis}
                    aria-label={`${it.label} ${selected} later by ${stepLabel(step)}`}
                    onClick={() => nudge(it, 1)}
                  >
                    ▶
                  </button>
                    <div className="te2-steps" role="group" aria-label="Nudge step">
                    {STEPS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        className={'te2-step' + (step === s ? ' is-on' : '')}
                        aria-pressed={step === s}
                        onClick={() => chooseStep(s)}
                      >
                        {stepLabel(s)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="te2-actions">
                  <button
                    type="button"
                    className={'btn te2-loop ' + (looping ? 'primary' : 'secondary')}
                    disabled={dis}
                    aria-pressed={looping}
                    aria-label={looping ? `Pause loop ${it.label}` : `Loop ${it.label}`}
                    onClick={() => toggleLoop(it)}
                  >
                    {looping ? '⏸ Pause' : '▶ Loop'}
                  </button>
                  <button
                    type="button"
                    className="btn secondary te2-mark"
                    disabled={dis}
                    aria-label={`Mark ${selected} of ${it.label} at player position`}
                    onClick={() => mark(it)}
                  >
                    ● Mark
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
