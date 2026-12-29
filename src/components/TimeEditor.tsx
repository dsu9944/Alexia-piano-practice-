import { useEffect, useRef, useState } from 'react'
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

const NUDGES = [-1, -0.1, -0.05, -0.01, 0.01, 0.05, 0.1, 1]
const PREVIEW_LENGTHS = [0.5, 1, 2]
const PREVIEW_LEN_KEY = 'alexia-piano-preview-length'
const PAST_END_SEC = 0.5
const LEAD_IN_SEC = 1.5

function loadPreviewLen(): number {
  try {
    const v = Number(localStorage.getItem(PREVIEW_LEN_KEY))
    if (PREVIEW_LENGTHS.includes(v)) return v
  } catch {
    /* ignore */
  }
  return 1
}

function nudgeLabel(d: number): string {
  const sign = d < 0 ? '−' : '+'
  const a = Math.abs(d)
  if (a >= 1) return `${sign}${a}s`
  return `${sign}${Math.round(a * 1000)}ms`
}

function lenLabel(l: number): string {
  return `${l}s`
}

function TimeInput({
  value,
  disabled,
  ariaLabel,
  onCommit,
}: {
  value: number
  disabled?: boolean
  ariaLabel: string
  onCommit: (v: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = draft ?? fmtMs(value)
  const commit = () => {
    if (draft == null) return
    const n = parseSec(draft)
    setDraft(null)
    if (n != null && roundMs(Math.max(0, n)) !== roundMs(value)) onCommit(roundMs(Math.max(0, n)))
  }
  return (
    <input
      type="text"
      inputMode="decimal"
      className="te-input"
      value={shown}
      disabled={disabled}
      readOnly={disabled}
      aria-label={ariaLabel}
      onFocus={(e) => {
        setDraft(fmtMs(value))
        e.currentTarget.select()
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
      }}
    />
  )
}

interface LiveState {
  id: string
  which: Which
}
interface TapState {
  id: string
  which: Which
  from: number
}

/**
 * Edit saved lines/bars after creating them: millisecond timestamps, nudge buttons,
 * mark from the current playback position, listen previews, live looping adjustment
 * and tap-to-mark while playing.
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
  const [previewLen, setPreviewLen] = useState<number>(loadPreviewLen)
  const [live, setLive] = useState<LiveState | null>(null)
  const [tap, setTap] = useState<TapState | null>(null)
  const getPlayerRef = useRef(getPlayer)
  getPlayerRef.current = getPlayer
  const itemsRef = useRef(items)
  itemsRef.current = items
  const previewLenRef = useRef(previewLen)
  previewLenRef.current = previewLen
  const liveRef = useRef(live)
  liveRef.current = live

  useEffect(() => {
    const read = () => {
      try {
        const t = getPlayerRef.current()?.getCurrentTime() ?? 0
        if (Number.isFinite(t)) setNow((p) => (Math.abs(p - t) > 0.005 ? t : p))
      } catch {
        /* not ready */
      }
    }
    const id = window.setInterval(read, 100)
    return () => window.clearInterval(id)
  }, [])

  const choosePreviewLen = (l: number) => {
    setPreviewLen(l)
    try {
      localStorage.setItem(PREVIEW_LEN_KEY, String(l))
    } catch {
      /* ignore */
    }
  }

  const duration = () => {
    try {
      const d = getPlayerRef.current()?.getDuration?.() ?? 0
      return Number.isFinite(d) && d > 0 ? d : Number.POSITIVE_INFINITY
    } catch {
      return Number.POSITIVE_INFINITY
    }
  }

  const currentTime = () => {
    getPlayerRef.current()?.releaseClip?.()
    return roundMs(Math.max(0, getPlayerRef.current()?.getCurrentTime() ?? 0))
  }

  /** Window played by the live loop around a point, using the latest saved times. */
  const liveWindow = (it: EditableItem, which: Which): { from: number; to: number } => {
    const len = previewLenRef.current
    if (which === 'start') {
      return { from: it.startSec, to: Math.min(it.endSec, it.startSec + len) }
    }
    return { from: Math.max(it.startSec, it.endSec - len), to: it.endSec }
  }

  // Live loop: replay the short window around the point; each new loop reads the latest times,
  // so nudges are heard on the next loop without stopping.
  useEffect(() => {
    if (!live) return
    let cancelled = false
    let clipFrom = 0
    let clipTo = 0
    let startedAt = 0
    let lastT = -1
    let stillTicks = 0

    const begin = () => {
      const p = getPlayerRef.current()
      const it = itemsRef.current.find((x) => x.id === live.id)
      if (!p || !it) return
      const w = liveWindow(it, live.which)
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
      // Player stopped by itself (e.g. clip ended) and stayed still for ~150 ms.
      const stopped = stillTicks >= 5 && elapsed > 0.4
      // Safety: far past the expected end.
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
  }, [live?.id, live?.which])

  const stopLive = (pause = true) => {
    if (liveRef.current) setLive(null)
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
      // stop looping when the editor closes
      if (liveRef.current) {
        try {
          getPlayerRef.current()?.pause()
        } catch {
          /* ignore */
        }
      }
    }
  }, [])

  const isLive = (it: EditableItem, which: Which) => live?.id === it.id && live.which === which

  const toggleLive = (it: EditableItem, which: Which) => {
    setTap(null)
    if (isLive(it, which)) {
      stopLive()
      setMsg('Live adjust stopped.')
      return
    }
    setLive({ id: it.id, which })
    setMsg(
      `🔁 Live adjust ${which} of ${it.label}: the short window around the ${which} loops. Nudge and listen — the change plays on the next loop.`,
    )
  }

  const setStart = (it: EditableItem, v: number, why: string): number | null => {
    const s = roundMs(Math.max(0, Math.min(v, duration())))
    if (s >= it.endSec - 0.01) {
      setMsg(`Start must be before the end (${fmtMs(it.endSec)}s).`)
      return null
    }
    onChange(it.id, { startSec: s })
    setMsg(`${it.label}: start ${why} ${fmtMs(s)}s.`)
    return s
  }
  const setEnd = (it: EditableItem, v: number, why: string): number | null => {
    const e = roundMs(Math.max(0, Math.min(v, duration())))
    if (e <= it.startSec + 0.01) {
      setMsg(`End must be after the start (${fmtMs(it.startSec)}s).`)
      return null
    }
    onChange(it.id, { endSec: e })
    setMsg(`${it.label}: end ${why} ${fmtMs(e)}s.`)
    return e
  }

  const nudge = (it: EditableItem, which: Which, d: number) => {
    if (which === 'start') {
      const s = setStart(it, roundMs(it.startSec + d), 'moved to')
      if (s == null) return
      if (isLive(it, 'start')) {
        setMsg(`${it.label}: start moved to ${fmtMs(s)}s — listen on the next loop.`)
        return
      }
      stopLive(false)
      getPlayerRef.current()?.playClip(s, Math.min(it.endSec, s + previewLen))
    } else {
      const e = setEnd(it, roundMs(it.endSec + d), 'moved to')
      if (e == null) return
      if (isLive(it, 'end')) {
        setMsg(`${it.label}: end moved to ${fmtMs(e)}s — listen on the next loop.`)
        return
      }
      stopLive(false)
      getPlayerRef.current()?.playClip(Math.max(it.startSec, e - previewLen), e)
    }
  }

  const playFromStart = (it: EditableItem) => {
    stopLive(false)
    getPlayerRef.current()?.playClip(it.startSec, it.endSec)
    setMsg(`▶ ${it.label} from ${fmtMs(it.startSec)}s to ${fmtMs(it.endSec)}s.`)
  }
  const playUpToEnd = (it: EditableItem) => {
    stopLive(false)
    const from = Math.max(it.startSec, it.endSec - previewLen)
    getPlayerRef.current()?.playClip(from, it.endSec)
    setMsg(`▶ ${it.label}: last ${fmtMs(it.endSec - from)}s, stopping at ${fmtMs(it.endSec)}s.`)
  }
  const playPastEnd = (it: EditableItem) => {
    stopLive(false)
    const from = Math.max(it.startSec, it.endSec - previewLen)
    const to = Math.min(duration(), it.endSec + PAST_END_SEC)
    getPlayerRef.current()?.playClip(from, to)
    setMsg(
      `▶ ${it.label}: from ${fmtMs(from)}s past the end (${fmtMs(it.endSec)}s) to ${fmtMs(to)}s — hear if the stop cuts a note early or late.`,
    )
  }
  const playBeforeStart = (it: EditableItem) => {
    stopLive(false)
    const from = Math.max(0, it.startSec - PAST_END_SEC)
    const to = Math.min(it.endSec, it.startSec + previewLen)
    getPlayerRef.current()?.playClip(from, to)
    setMsg(`▶ ${it.label}: from ${fmtMs(from)}s (just before the start) to ${fmtMs(to)}s.`)
  }

  const startTapMark = (it: EditableItem, which: Which) => {
    stopLive(false)
    const point = which === 'start' ? it.startSec : it.endSec
    const from = Math.max(0, point - LEAD_IN_SEC)
    const to = Math.min(duration(), which === 'start' ? Math.max(it.endSec, point + 3) : point + 3)
    getPlayerRef.current()?.playClip(from, to)
    setTap({ id: it.id, which, from })
    setMsg(`Playing from ${fmtMs(from)}s. Tap “Mark ${which} now” exactly when the note sounds.`)
  }
  const tapMarkNow = (it: EditableItem, which: Which) => {
    const p = getPlayerRef.current()
    const t = roundMs(Math.max(0, p?.getCurrentTime() ?? 0))
    try {
      p?.pause()
    } catch {
      /* ignore */
    }
    if (which === 'start') setStart(it, t, 'marked at')
    else setEnd(it, t, 'marked at')
    setTap(null)
  }

  return (
    <div className="time-editor card" data-testid="time-editor">
      <div className="te-head">
        <h3>{title}</h3>
        {onClose && (
          <button
            type="button"
            className="btn tiny ghost"
            onClick={() => {
              stopLive()
              onClose()
            }}
          >
            Close
          </button>
        )}
      </div>
      <p className="hint">
        Times are in seconds with milliseconds (e.g. 12.345). Nudge a time and it plays straight away. Use 🔁 Live
        adjust to hear a short loop around the start or end while you nudge.
      </p>
      <div className="te-len" role="group" aria-label="Preview length">
        <span className="te-len-label">Preview length</span>
        {PREVIEW_LENGTHS.map((l) => (
          <button
            key={l}
            type="button"
            className={'btn te-len-btn ' + (previewLen === l ? 'primary' : 'secondary')}
            aria-pressed={previewLen === l}
            onClick={() => choosePreviewLen(l)}
          >
            {lenLabel(l)}
          </button>
        ))}
      </div>
      <p className="te-now" aria-live="off">
        Player position: <strong>{fmtMs(now)}s</strong>
      </p>
      {msg && (
        <p className="section-status" role="status">
          {msg}
        </p>
      )}
      {onAdd && (
        <div className="section-toolbar">
          <button type="button" className="btn secondary" onClick={onAdd}>
            + Add section
          </button>
        </div>
      )}
      {note && <p className="hint">{note}</p>}
      {items.length === 0 ? (
        <p className="hint">{emptyText}</p>
      ) : (
        <ul className="section-edit-list te-list">
          {items.map((it) => (
            <li key={it.id} className="section-edit-card te-card" data-edit-id={it.id}>
              <div className="section-edit-top">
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
                <button
                  type="button"
                  className="btn tiny secondary"
                  onClick={() => playFromStart(it)}
                  disabled={it.disabled}
                >
                  ▶ Play
                </button>
                <button
                  type="button"
                  className="btn tiny secondary"
                  onClick={() => {
                    stopLive()
                    setTap(null)
                  }}
                  aria-label={`Stop ${it.label}`}
                >
                  ⏸
                </button>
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

              {(['start', 'end'] as const).map((which) => {
                const isStart = which === 'start'
                const locked = isStart && !!it.startLocked
                const value = isStart ? it.startSec : it.endSec
                const disabled = locked || !!it.disabled
                const liveOn = isLive(it, which)
                const tapOn = tap?.id === it.id && tap.which === which
                return (
                  <div key={which} className={`te-point te-point-${which}` + (liveOn ? ' is-live' : '')}>
                    <div className="te-point-head">
                      <span className="te-point-label">
                        {isStart ? 'Start' : 'End'} (sec)
                        {locked && <span className="locked-hint"> ← prev end</span>}
                      </span>
                      <TimeInput
                        value={value}
                        disabled={disabled}
                        ariaLabel={`${it.label} ${which} seconds`}
                        onCommit={(v) => (isStart ? setStart(it, v, 'set to') : setEnd(it, v, 'set to'))}
                      />
                      {!locked && (
                        <button
                          type="button"
                          className="btn secondary te-mark"
                          disabled={it.disabled}
                          onClick={() =>
                            isStart
                              ? setStart(it, currentTime(), 'marked at')
                              : setEnd(it, currentTime(), 'marked at')
                          }
                        >
                          Mark {which} here
                        </button>
                      )}
                    </div>
                    {!locked && (
                      <div className="te-nudges" role="group" aria-label={`${it.label} ${which} nudge`}>
                        {NUDGES.map((d) => (
                          <button
                            key={d}
                            type="button"
                            className="btn secondary te-nudge"
                            disabled={it.disabled}
                            aria-label={`${it.label} ${which} ${nudgeLabel(d)}`}
                            onClick={() => nudge(it, which, d)}
                          >
                            {nudgeLabel(d)}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="te-preview">
                      {isStart ? (
                        <>
                          <button
                            type="button"
                            className="btn primary te-preview-btn"
                            disabled={it.disabled}
                            onClick={() => playFromStart(it)}
                          >
                            ▶ Play from start
                          </button>
                          <button
                            type="button"
                            className="btn secondary te-preview-btn"
                            disabled={it.disabled}
                            onClick={() => playBeforeStart(it)}
                          >
                            ▶ Play from 0.5s before start
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="btn primary te-preview-btn"
                            disabled={it.disabled}
                            onClick={() => playUpToEnd(it)}
                          >
                            ▶ Play last {lenLabel(previewLen)} up to end
                          </button>
                          <button
                            type="button"
                            className="btn secondary te-preview-btn"
                            disabled={it.disabled}
                            onClick={() => playPastEnd(it)}
                          >
                            ▶ Play past end (+0.5s)
                          </button>
                        </>
                      )}
                      {!locked && (
                        <>
                          <button
                            type="button"
                            className={'btn te-preview-btn te-live-btn ' + (liveOn ? 'primary' : 'secondary')}
                            disabled={it.disabled}
                            aria-pressed={liveOn}
                            onClick={() => toggleLive(it, which)}
                          >
                            {liveOn ? `⏹ Stop live adjust (${which})` : `🔁 Live adjust ${which}`}
                          </button>
                          {tapOn ? (
                            <button
                              type="button"
                              className="btn primary te-preview-btn te-tap-now"
                              onClick={() => tapMarkNow(it, which)}
                            >
                              ● Mark {which} NOW
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn secondary te-preview-btn te-tap-start"
                              disabled={it.disabled}
                              onClick={() => startTapMark(it, which)}
                            >
                              ▶ Play &amp; tap to mark {which}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
