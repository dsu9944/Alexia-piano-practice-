import { useEffect, useRef, useState } from 'react'
import type { PracticeSection } from '../types'
import type { YouTubePlayerHandle } from './YouTubePlayer'

export interface TimelineChunkItem {
  section: PracticeSection
  startSec: number
  endSec: number
}

interface Props {
  chunks: TimelineChunkItem[]
  selectedId: string | null
  onSelectChunk: (section: PracticeSection) => void
  onDeleteChunk?: (section: PracticeSection) => void
  onUndoDelete?: (section: PracticeSection, index: number) => void
  /** Show an Edit button on each row (edit timestamps after saving). */
  onEditChunk?: (section: PracticeSection) => void
  /** Player(s) for the video on screen. For Cradle Song pass the player of the hand video being shown. */
  getPlayer: () => YouTubePlayerHandle | null
  /** Changes when the video on screen changes (e.g. hand switch), so the duration is read again. */
  videoKey?: string
  mode?: 'single' | 'range' | 'whole'
  activeRange?: { startSec: number; endSec: number } | null
  ariaLabel?: string
}

function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const s = Math.floor(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function fmtSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.000s'
  return `${(Math.round(sec * 1000) / 1000).toFixed(3)}s`
}

export function ChunkTimeline({
  chunks,
  selectedId,
  onSelectChunk,
  onDeleteChunk,
  onUndoDelete,
  onEditChunk,
  getPlayer,
  videoKey,
  mode = 'single',
  activeRange,
  ariaLabel = 'Saved chunks timeline',
}: Props) {
  const [duration, setDuration] = useState(0)
  const [currentTime, setCurrentTime] = useState(0)
  const getPlayerRef = useRef(getPlayer)
  getPlayerRef.current = getPlayer

  const [openRowId, setOpenRowId] = useState<string | null>(null)
  const [swipingState, setSwipingState] = useState<{ id: string; offset: number; dragging: boolean } | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const confirmTimer = useRef<number | null>(null)
  const [undoState, setUndoState] = useState<{ section: PracticeSection; index: number } | null>(null)

  const undoTimerRef = useRef<number | null>(null)
  const activeRowId = useRef<string | null>(null)
  const startX = useRef(0)
  const startY = useRef(0)
  const initialOffset = useRef(0)
  const dragState = useRef<'undecided' | 'vertical' | 'horizontal'>('undecided')
  const rowWidthRef = useRef(0)
  const wasSwipedRef = useRef(false)

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
    }
  }, [])

  // Read the video length and position a few times a second (cheap; keeps the marker in sync).
  useEffect(() => {
    setDuration(0)
    const read = () => {
      const p = getPlayerRef.current()
      if (!p) return
      try {
        const d = p.getDuration?.() ?? 0
        if (Number.isFinite(d) && d > 0) setDuration((prev) => (Math.abs(prev - d) > 0.05 ? d : prev))
        const t = p.getCurrentTime()
        if (Number.isFinite(t)) setCurrentTime((prev) => (Math.abs(prev - t) > 0.05 ? t : prev))
      } catch {
        /* player not ready */
      }
    }
    read()
    const timer = window.setInterval(read, 200)
    return () => window.clearInterval(timer)
  }, [videoKey])

  const maxChunkEnd = chunks.reduce((m, c) => Math.max(m, c.endSec), 0)
  // Until the real length is known, scale to the last chunk end (rounded up).
  const scale = duration > 0 ? Math.max(duration, maxChunkEnd) : Math.max(10, Math.ceil(maxChunkEnd * 1.05))

  const pct = (sec: number) => Math.max(0, Math.min(100, (sec / scale) * 100))

  // Sort chunks by start time, then end time for clean list ordering
  const sorted = [...chunks].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)

  const rangeStart = activeRange ? pct(activeRange.startSec) : 0
  const rangeEnd = activeRange ? pct(activeRange.endSec) : 0

  /** Visible delete button: first tap asks, second tap (within 4s) deletes. */
  const handleDeleteTap = (section: PracticeSection) => {
    if (confirmTimer.current) window.clearTimeout(confirmTimer.current)
    if (confirmId !== section.id) {
      setConfirmId(section.id)
      confirmTimer.current = window.setTimeout(() => setConfirmId(null), 4000)
      return
    }
    setConfirmId(null)
    handleDelete(section)
  }

  const handleDelete = (section: PracticeSection) => {
    setConfirmId(null)
    setOpenRowId((prev) => (prev === section.id ? null : prev))
    setSwipingState(null)
    const originalIndex = chunks.findIndex((c) => c.section.id === section.id)
    onDeleteChunk?.(section)

    if (onUndoDelete && originalIndex >= 0) {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current)
      setUndoState({ section, index: originalIndex })
      undoTimerRef.current = window.setTimeout(() => {
        setUndoState(null)
        undoTimerRef.current = null
      }, 6000)
    }
  }

  const handleUndo = () => {
    if (undoState && onUndoDelete) {
      onUndoDelete(undoState.section, undoState.index)
      if (undoTimerRef.current) {
        window.clearTimeout(undoTimerRef.current)
        undoTimerRef.current = null
      }
      setUndoState(null)
    }
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>, sectionId: string) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    activeRowId.current = sectionId
    startX.current = e.clientX
    startY.current = e.clientY
    dragState.current = 'undecided'
    initialOffset.current = openRowId === sectionId ? -96 : 0
    rowWidthRef.current = e.currentTarget.getBoundingClientRect().width
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>, sectionId: string) => {
    if (activeRowId.current !== sectionId || dragState.current === 'vertical') return

    const dx = e.clientX - startX.current
    const dy = e.clientY - startY.current

    if (dragState.current === 'undecided') {
      if (Math.abs(dy) > 6 && Math.abs(dy) > Math.abs(dx)) {
        dragState.current = 'vertical'
        return
      }
      if (Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(dy)) {
        dragState.current = 'horizontal'
        wasSwipedRef.current = true
        if (openRowId && openRowId !== sectionId) {
          setOpenRowId(null)
        }
      }
    }

    if (dragState.current === 'horizontal') {
      const newOffset = Math.min(0, Math.max(-rowWidthRef.current, initialOffset.current + dx))
      setSwipingState({ id: sectionId, offset: newOffset, dragging: true })
    }
  }

  const handlePointerUpOrCancel = (_e: React.PointerEvent<HTMLDivElement>, item: TimelineChunkItem) => {
    if (activeRowId.current !== item.section.id) return

    if (dragState.current === 'horizontal') {
      const currentOffset =
        swipingState?.id === item.section.id ? swipingState.offset : initialOffset.current
      const width = rowWidthRef.current || 300

      if (-currentOffset > Math.min(width * 0.6, 220)) {
        handleDelete(item.section)
      } else if (-currentOffset > 48) {
        setOpenRowId(item.section.id)
        setSwipingState(null)
      } else {
        setOpenRowId(null)
        setSwipingState(null)
      }

      setTimeout(() => {
        wasSwipedRef.current = false
      }, 200)
    }

    activeRowId.current = null
    dragState.current = 'undecided'
  }

  return (
    <div className="chunk-timeline" role="region" aria-label={ariaLabel} data-duration={Math.round(scale * 10) / 10}>
      <div className="timeline-ends" aria-hidden="true">
        <span>0:00</span>
        <span>{duration > 0 ? fmtClock(scale) : ''}</span>
      </div>

      <div className="timeline-track">
        {mode === 'whole' && <div className="timeline-mode-highlight" style={{ left: 0, width: '100%' }} />}
        {mode === 'range' && activeRange && (
          <div
            className="timeline-mode-highlight"
            style={{ left: `${rangeStart}%`, width: `${Math.max(0, rangeEnd - rangeStart)}%` }}
          />
        )}
        {sorted.map((item) => {
          const startPct = pct(item.startSec)
          const endPct = pct(item.endSec)
          const widthPct = Math.max(0, endPct - startPct)
          const isSelected = item.section.id === selectedId && mode === 'single'

          return (
            <button
              key={item.section.id}
              type="button"
              className={'timeline-segment' + (isSelected ? ' is-selected' : '')}
              style={{
                left: `${startPct}%`,
                width: `max(8px, ${widthPct}%)`,
              }}
              onClick={() => onSelectChunk(item.section)}
              aria-label={`Play ${item.section.label} (${fmtSec(item.startSec)} to ${fmtSec(item.endSec)})`}
              aria-pressed={isSelected}
              data-chunk-id={item.section.id}
              data-start={item.startSec}
              data-end={item.endSec}
              title={`${item.section.label} (${fmtSec(item.startSec)} → ${fmtSec(item.endSec)})`}
            />
          )
        })}
        {scale > 0 && currentTime >= 0 && (
          <div
            className="timeline-playhead"
            style={{ left: `${pct(currentTime)}%` }}
            aria-hidden="true"
            data-testid="timeline-playhead"
          />
        )}
      </div>

      <div className="timeline-list">
        {sorted.map((item) => {
          const isSelected = item.section.id === selectedId && mode === 'single'
          const isThisSwiping = swipingState?.id === item.section.id
          const offset = isThisSwiping
            ? swipingState.offset
            : openRowId === item.section.id
              ? -96
              : 0
          const isAnimating = !isThisSwiping || !swipingState.dragging

          return (
            <div key={item.section.id} className="timeline-swipe-row">
              {onDeleteChunk && (
                <button
                  type="button"
                  className="timeline-swipe-remove"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleDelete(item.section)
                  }}
                  aria-label={`Remove ${item.section.label}`}
                >
                  Remove
                </button>
              )}
              <div
                className={'timeline-label' + (isSelected ? ' is-selected' : '') + (isAnimating ? ' is-animating' : '') +
                  (offset < 0 ? ' is-swiped' : '')}
                style={{ width: `calc(100% - ${-offset}px)` }}
                onPointerDown={(e) => handlePointerDown(e, item.section.id)}
                onPointerMove={(e) => handlePointerMove(e, item.section.id)}
                onPointerUp={(e) => handlePointerUpOrCancel(e, item)}
                onPointerCancel={(e) => handlePointerUpOrCancel(e, item)}
                onClick={() => {
                  if (wasSwipedRef.current) return
                  if (openRowId) {
                    setOpenRowId(null)
                    return
                  }
                  onSelectChunk(item.section)
                }}
              >
                <span className="timeline-swatch" aria-hidden="true" />
                <button
                  type="button"
                  className="timeline-label-main cradle-chip"
                  onClick={(e) => {
                    if (wasSwipedRef.current) return
                    e.stopPropagation()
                    if (openRowId) {
                      setOpenRowId(null)
                      return
                    }
                    onSelectChunk(item.section)
                  }}
                  aria-pressed={isSelected}
                  data-chunk-id={item.section.id}
                >
                  <span className="timeline-label-title cradle-chip-title">{item.section.label}</span>
                  <span className="timeline-label-time cradle-chip-times">
                    {fmtSec(item.startSec)} → {fmtSec(item.endSec)}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn tiny secondary timeline-label-replay cradle-replay-btn"
                  onClick={(e) => {
                    if (wasSwipedRef.current) return
                    e.stopPropagation()
                    if (openRowId) {
                      setOpenRowId(null)
                      return
                    }
                    onSelectChunk(item.section)
                  }}
                  aria-label={`Replay ${item.section.label}`}
                >
                  ▶
                </button>
                {onEditChunk && (
                  <button
                    type="button"
                    className="btn tiny secondary timeline-label-edit"
                    onClick={(e) => {
                      if (wasSwipedRef.current) return
                      e.stopPropagation()
                      if (openRowId) {
                        setOpenRowId(null)
                        return
                      }
                      onEditChunk(item.section)
                    }}
                    aria-label={`Edit ${item.section.label}`}
                    title="Edit times"
                  >
                    ✏️
                  </button>
                )}
                {onDeleteChunk && (
                  <button
                    type="button"
                    className="btn tiny ghost timeline-label-pause"
                    onClick={(e) => {
                      if (wasSwipedRef.current) return
                      e.stopPropagation()
                      if (openRowId) {
                        setOpenRowId(null)
                        return
                      }
                      getPlayer()?.pause()
                    }}
                    aria-label={`Pause ${item.section.label}`}
                    title="Pause"
                  >
                    ⏸
                  </button>
                )}
                {onDeleteChunk && (
                  <button
                    type="button"
                    className={'btn tiny ghost timeline-label-del' + (confirmId === item.section.id ? ' is-confirm' : '')}
                    onClick={(e) => {
                      if (wasSwipedRef.current) return
                      e.stopPropagation()
                      handleDeleteTap(item.section)
                    }}
                    aria-label={
                      confirmId === item.section.id
                        ? `Confirm delete ${item.section.label}`
                        : `Delete ${item.section.label}`
                    }
                    title="Delete"
                  >
                    {confirmId === item.section.id ? 'Delete?' : '🗑'}
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>

      {undoState && onUndoDelete && (
        <div className="timeline-undo-bar" role="status">
          <span>Removed &ldquo;{undoState.section.label}&rdquo;</span>
          <button type="button" className="btn tiny secondary" onClick={handleUndo}>
            Undo
          </button>
        </div>
      )}
    </div>
  )
}
