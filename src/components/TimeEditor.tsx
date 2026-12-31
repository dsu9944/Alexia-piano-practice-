import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { fmtMs, parseSec, roundMs } from '../lib/timeFmt'

/** Minimal player controls the editor needs (YouTube player or Alexia's take player). */
export interface EditorPlayer {
  getCurrentTime: () => number
  getDuration?: () => number
  pause: () => void
  playClip: (startSec: number, endSec: number) => unknown
  releaseClip?: () => void
  isSeeking?: () => boolean
  setExternalEndControl?: (on: boolean) => void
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

interface Times {
  startSec: number
  endSec: number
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
  /** Live values while a handle is being dragged or a nudge burst is waiting to be saved. */
  const [draft, setDraft] = useState<Record<string, Times>>({})
  const draftRef = useRef(draft)
  /** Single-level undo of the last drag / nudge burst / Mark / typed edit. */
  const [undoInfo, setUndoInfo] = useState<{ id: string; prev: Times } | null>(null)
  const undoTimer = useRef<number | null>(null)
  const burstRef = useRef<{ id: string; prev: Times; at: number } | null>(null)
  const saveTimer = useRef<number | null>(null)
  const pendingRef = useRef<Record<string, Times>>({})
  const rootRef = useRef<HTMLDivElement | null>(null)
  const [confirmDel, setConfirmDel] = useState<string | null>(null)

  const getPlayerRef = useRef(getPlayer)
  getPlayerRef.current = getPlayer
  const itemsRef = useRef(items)
  itemsRef.current = items
  const selRef = useRef(sel)
  selRef.current = sel
  const loopRef = useRef(loopId)
  loopRef.current = loopId
  const dragRef = useRef<DragState | null>(null)
  const dragBefore = useRef<{ id: string; prev: Times } | null>(null)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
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

  const eff = (it: EditableItem): EditableItem => {
    const d = draftRef.current[it.id]
    return d ? { ...it, startSec: d.startSec, endSec: d.endSec } : it
  }
  const latest = (id: string): EditableItem | undefined => {
    const it = itemsRef.current.find((x) => x.id === id)
    return it ? eff(it) : undefined
  }

  const flushSaves = () => {
    if (saveTimer.current != null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    const pend = pendingRef.current
    pendingRef.current = {}
    for (const [id, t] of Object.entries(pend)) {
      const it = itemsRef.current.find((x) => x.id === id)
      const patch: { startSec?: number; endSec?: number } = {}
      if (!it || roundMs(it.startSec) !== t.startSec) patch.startSec = t.startSec
      if (!it || roundMs(it.endSec) !== t.endSec) patch.endSec = t.endSec
      if (patch.startSec !== undefined || patch.endSec !== undefined) onChangeRef.current(id, patch)
    }
  }
  const flushRef = useRef(flushSaves)
  flushRef.current = flushSaves

  /** Save soon (debounced) — used for rapid nudges. */
  const queueSave = (id: string, t: Times) => {
    pendingRef.current[id] = t
    if (saveTimer.current != null) window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => flushRef.current(), 350)
  }

  const setDraftFor = (id: string, t: Times | null) => {
    const next = { ...draftRef.current }
    if (t) next[id] = t
    else delete next[id]
    draftRef.current = next
    setDraft(next)
  }

  const showUndo = (id: string, prev: Times) => {
    setUndoInfo({ id, prev })
    if (undoTimer.current != null) window.clearTimeout(undoTimer.current)
    undoTimer.current = window.setTimeout(() => {
      setUndoInfo(null)
      undoTimer.current = null
    }, 8000)
  }

  // Drop drafts once the saved items reflect them.
  useEffect(() => {
    const d = draftRef.current
    let changed = false
    const next = { ...d }
    for (const [id, t] of Object.entries(d)) {
      if (pendingRef.current[id] || dragRef.current?.id === id) continue
      const it = items.find((x) => x.id === id)
      if (!it || (roundMs(it.startSec) === t.startSec && roundMs(it.endSec) === t.endSec)) {
        delete next[id]
        changed = true
      }
    }
    if (changed) {
      draftRef.current = next
      setDraft(next)
    }
    // If the edited item disappeared (deleted), forget its undo.
    if (undoInfo && !items.some((x) => x.id === undoInfo.id)) setUndoInfo(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items])

  // Tell the page an editor is on screen, so the video can stay pinned at the top.
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    const root = document.documentElement
    let counted = false
    const setCounted = (on: boolean) => {
      if (on === counted) return
      counted = on
      const n = Number(root.dataset.editing || '0') + (on ? 1 : -1)
      root.dataset.editing = String(Math.max(0, n))
      root.classList.toggle('editing-sections', n > 0)
    }
    const visible = () => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
    const sync = () => setCounted(visible())
    sync()
    const details = el.closest('details')
    details?.addEventListener('toggle', sync)
    const mo = new MutationObserver(sync)
    mo.observe(document.body, { attributes: true, subtree: true, attributeFilter: ['open', 'style', 'class', 'hidden'] })
    return () => {
      details?.removeEventListener('toggle', sync)
      mo.disconnect()
      setCounted(false)
    }
  }, [])

  useEffect(() => {
    return () => {
      flushRef.current()
      if (undoTimer.current != null) window.clearTimeout(undoTimer.current)
    }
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
  // latest times and the currently selected handle, so drags, nudges and marks are
  // heard on the next repeat without stopping.
  useEffect(() => {
    if (!loopId) return
    let cancelled = false
    let clipFrom = 0
    let clipTo = 0
    let startedAt = 0
    let lastT = -1
    let stillTicks = 0
    let awaitingSeek = false
    let owner: EditorPlayer | null = null

    const begin = () => {
      const p = getPlayerRef.current()
      const it = latest(loopId)
      if (!p || !it) return
      const w = loopWindow(it, selectedOfRef(it))
      clipFrom = w.from
      clipTo = Math.max(w.to, w.from + 0.15)
      startedAt = Date.now()
      lastT = -1
      stillTicks = 0
      awaitingSeek = true
      owner = p
      try {
        p.setExternalEndControl?.(true)
      } catch {
        /* ignore */
      }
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
      if (awaitingSeek) {
        // Wait until the player really is at (or just past) the loop start before judging
        // the end — a slow seek can leave the old position reported for a while.
        let seeking = false
        try {
          seeking = p.isSeeking?.() ?? false
        } catch {
          seeking = false
        }
        const nearStart = t >= clipFrom - 0.3 && t <= clipFrom + Math.max(0.6, clipTo - clipFrom)
        if ((seeking || !nearStart) && elapsed < 2.5) return
        awaitingSeek = false
        startedAt = Date.now() - Math.max(0, t - clipFrom) * 1000
        lastT = t
        return
      }
      if (elapsed < 0.05) return
      if (Math.abs(t - lastT) < 0.0005) stillTicks++
      else stillTicks = 0
      lastT = t
      const reachedEnd = t >= clipTo - 0.015
      const stopped = stillTicks >= 8 && elapsed > 0.4
      const overdue = elapsed > clipTo - clipFrom + 2.5
      if (reachedEnd || stopped || overdue) begin()
    }
    begin()
    const timer = window.setInterval(tick, 30)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      try {
        owner?.setExternalEndControl?.(false)
      } catch {
        /* ignore */
      }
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

  /**
   * Compute and apply a new start/end. mode:
   *  - 'save': write through now
   *  - 'draft': keep in local state only (dragging)
   *  - 'debounce': local state now, save shortly after the last change (nudges)
   */
  const setWhich = (
    it0: EditableItem,
    which: Which,
    v: number,
    mode: 'save' | 'draft' | 'debounce' = 'save',
  ): number | null => {
    const it = latest(it0.id) ?? it0
    if (which === 'start' && it.startLocked) return null
    const x = roundMs(Math.max(0, Math.min(v, duration())))
    if (which === 'start' && x >= it.endSec - 0.01) {
      setMsg('Start must be before the end (' + fmtMs(it.endSec) + ').')
      return null
    }
    if (which === 'end' && x <= it.startSec + 0.01) {
      setMsg('End must be after the start (' + fmtMs(it.startSec) + ').')
      return null
    }
    setMsg(null)
    const cur: Times = { startSec: roundMs(it.startSec), endSec: roundMs(it.endSec) }
    const next: Times = which === 'start' ? { ...cur, startSec: x } : { ...cur, endSec: x }
    if (next.startSec === cur.startSec && next.endSec === cur.endSec) return x
    if (mode === 'save') {
      flushSaves()
      setDraftFor(it.id, next)
      const patch = which === 'start' ? { startSec: x } : { endSec: x }
      onChangeRef.current(it.id, patch)
    } else {
      setDraftFor(it.id, next)
      if (mode === 'debounce') queueSave(it.id, next)
    }
    return x
  }

  const timesOf = (it: EditableItem): Times => ({ startSec: roundMs(it.startSec), endSec: roundMs(it.endSec) })
  const differs = (a: EditableItem | undefined, b: Times) =>
    !!a && (roundMs(a.startSec) !== b.startSec || roundMs(a.endSec) !== b.endSec)

  const nudgeDir = (it0: EditableItem, which: Which, dir: -1 | 1) => {
    select(it0, which)
    const it = latest(it0.id) ?? it0
    const cur = which === 'start' ? it.startSec : it.endSec
    const before = timesOf(it)
    const r = setWhich(it, which, roundMs(cur + dir * step), 'debounce')
    if (r == null) return
    if (differs(latest(it.id), before)) showUndo(it.id, before)
  }

  const nudge = (it0: EditableItem, dir: -1 | 1) => {
    const it = latest(it0.id) ?? it0
    const which = selectedOf(it)
    const cur = which === 'start' ? it.startSec : it.endSec
    const before = timesOf(it)
    const r = setWhich(it, which, roundMs(cur + dir * step), 'debounce')
    if (r == null) return
    const now = Date.now()
    const b = burstRef.current
    if (!b || b.id !== it.id || now - b.at > 1500) burstRef.current = { id: it.id, prev: before, at: now }
    else b.at = now
    const base = burstRef.current!.prev
    if (differs(latest(it.id), base)) showUndo(it.id, base)
    else setUndoInfo(null)
  }

  const mark = (it0: EditableItem) => {
    const it = latest(it0.id) ?? it0
    const which = selectedOf(it)
    getPlayerRef.current()?.releaseClip?.()
    const t = roundMs(Math.max(0, getPlayerRef.current()?.getCurrentTime() ?? 0))
    const before = timesOf(it)
    // releaseClip only forgets the clip limit; if looping, the loop keeps running and the
    // new point is used on the next repeat.
    const r = setWhich(it, which, t)
    if (r == null) return
    if (differs(latest(it.id), before)) {
      burstRef.current = null
      showUndo(it.id, before)
    }
  }

  const commitTyped = (it0: EditableItem, which: Which, n: number) => {
    const it = latest(it0.id) ?? it0
    const before = timesOf(it)
    const r = setWhich(it, which, n)
    if (r == null) return
    if (differs(latest(it.id), before)) {
      burstRef.current = null
      showUndo(it.id, before)
    }
  }

  const undo = () => {
    if (!undoInfo) return
    flushSaves()
    const it = itemsRef.current.find((x) => x.id === undoInfo.id)
    if (it) {
      const patch: { startSec?: number; endSec?: number } = {}
      if (!it.startLocked && roundMs(it.startSec) !== undoInfo.prev.startSec) patch.startSec = undoInfo.prev.startSec
      if (roundMs(it.endSec) !== undoInfo.prev.endSec) patch.endSec = undoInfo.prev.endSec
      setDraftFor(it.id, null)
      if (patch.startSec !== undefined || patch.endSec !== undefined) onChangeRef.current(it.id, patch)
    }
    burstRef.current = null
    setUndoInfo(null)
    if (undoTimer.current != null) window.clearTimeout(undoTimer.current)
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
    dragBefore.current = { id: it.id, prev: timesOf(latest(it.id) ?? it) }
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
    const it = latest(d.id)
    if (!it || d.width <= 0) return
    const frac = Math.max(0, Math.min(1, (e.clientX - d.left) / d.width))
    let t = roundMs(d.lo + frac * (d.hi - d.lo))
    if (d.which === 'start') t = Math.min(t, roundMs(it.endSec - MIN_GAP))
    else t = Math.max(t, roundMs(it.startSec + MIN_GAP))
    // Live preview only: nothing is written to storage until the finger lifts.
    setWhich(it, d.which, t, 'draft')
  }

  const onHandleUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current
    if (!d || d.pointerId !== e.pointerId) return
    dragRef.current = null
    delete frozenView.current[d.id]
    const t = draftRef.current[d.id]
    if (t) {
      flushSaves()
      const it = itemsRef.current.find((x) => x.id === d.id)
      const patch: { startSec?: number; endSec?: number } = {}
      if (it && !it.startLocked && roundMs(it.startSec) !== t.startSec) patch.startSec = t.startSec
      if (it && roundMs(it.endSec) !== t.endSec) patch.endSec = t.endSec
      if (patch.startSec !== undefined || patch.endSec !== undefined) onChangeRef.current(d.id, patch)
      const b = dragBefore.current
      if (b && b.id === d.id && (b.prev.startSec !== t.startSec || b.prev.endSec !== t.endSec)) {
        burstRef.current = null
        showUndo(d.id, b.prev)
      }
    }
    dragBefore.current = null
    forceTick((n) => n + 1)
  }

  const pct = (t: number, v: { lo: number; hi: number }) =>
    Math.max(0, Math.min(100, ((t - v.lo) / (v.hi - v.lo)) * 100))

  return (
    <div className="time-editor card" data-testid="time-editor" ref={rootRef}>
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
      {undoInfo && (
        <div className="te2-undo" role="status">
          <span>
            Was {fmtMs(undoInfo.prev.startSec)} → {fmtMs(undoInfo.prev.endSec)}
          </span>
          <button type="button" className="btn tiny secondary te2-undo-btn" onClick={undo}>
            ↩ Undo
          </button>
        </div>
      )}
      {msg && (
        <p className="section-status te2-msg" role="status">
          {msg}
        </p>
      )}
      {items.length === 0 ? (
        <p className="hint">{emptyText}</p>
      ) : (
        <ul className="section-edit-list te-list">
          {items.map((raw) => {
            const it = draft[raw.id] ? { ...raw, startSec: draft[raw.id].startSec, endSec: draft[raw.id].endSec } : raw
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
                      onClick={() => {
                        if (confirmDel !== it.id) {
                          setConfirmDel(it.id)
                          return
                        }
                        setConfirmDel(null)
                        stopLoop()
                        onDelete(it.id)
                      }}
                    >
                      {confirmDel === it.id ? 'Delete?' : '✕'}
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
                        <button
                          type="button"
                          className="te2-time-name"
                          tabIndex={locked || dis ? -1 : 0}
                          aria-label={'Select ' + which + ' of ' + it.label}
                          onClick={() => {
                            if (locked || dis) return
                            select(it, which)
                          }}
                        >
                          {which === 'start' ? 'Start' : 'End'}
                          {locked ? ' 🔒' : ''}
                        </button>
                        {isTyping ? (
                          <TimeInput
                            value={value}
                            ariaLabel={`${it.label} ${which} seconds`}
                            onCommit={(n) => commitTyped(it, which, n)}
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
                            title={
                              locked
                                ? 'Locked: equals previous section’s end'
                                : isSel
                                  ? 'Tap again to type an exact time'
                                  : 'Tap to select'
                            }
                            onClick={() => {
                              if (locked) return
                              // First tap only selects the handle; a second tap on the
                              // already-selected time opens typing.
                              if (!isSel) {
                                select(it, which)
                                return
                              }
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
                    {(() => {
                      const w = loopWindow(it, selected)
                      const l = pct(w.from, v)
                      const r = pct(w.to, v)
                      return (
                        <div
                          className={'te2-loopwin te2-loopwin-' + selected + (looping ? ' is-looping' : '')}
                          data-loop-from={w.from}
                          data-loop-to={w.to}
                          style={{ left: l + '%', width: Math.max(0, r - l) + '%' }}
                          aria-hidden="true"
                        />
                      )
                    })()}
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
                          aria-valuemin={v.lo}
                          aria-valuemax={v.hi}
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
                              nudgeDir(it, which, e.key === 'ArrowLeft' ? -1 : 1)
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
                    −{stepLabel(step)}
                  </button>
                  <div className="te2-middle">
                    <button
                      type="button"
                      className={'te2-selected te2-selected-' + selected}
                      data-selected={selected}
                      disabled={dis || !!it.startLocked}
                      aria-label={'Adjusting ' + selected + (it.startLocked ? '' : '; tap to switch')}
                      onClick={() => select(it, selected === 'start' ? 'end' : 'start')}
                    >
                      {selected === 'start' ? 'Start' : 'End'}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn secondary te2-arrow te2-arrow-right"
                    disabled={dis}
                    aria-label={`${it.label} ${selected} later by ${stepLabel(step)}`}
                    onClick={() => nudge(it, 1)}
                  >
                    +{stepLabel(step)}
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
