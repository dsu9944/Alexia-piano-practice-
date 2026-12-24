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
  if (!Number.isFinite(sec) || sec < 0) return '0.0s'
  return `${(Math.round(sec * 10) / 10).toFixed(1)}s`
}

export function ChunkTimeline({
  chunks,
  selectedId,
  onSelectChunk,
  onDeleteChunk,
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
          return (
            <div
              key={item.section.id}
              className={'timeline-label' + (isSelected ? ' is-selected' : '')}
              onClick={() => onSelectChunk(item.section)}
            >
              <span className="timeline-swatch" aria-hidden="true" />
              <button
                type="button"
                className="timeline-label-main cradle-chip"
                onClick={(e) => {
                  e.stopPropagation()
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
                  e.stopPropagation()
                  onSelectChunk(item.section)
                }}
                aria-label={`Replay ${item.section.label}`}
              >
                ▶
              </button>
              {onDeleteChunk && isSelected && (
                <button
                  type="button"
                  className="btn tiny ghost timeline-label-delete cradle-editor-delete"
                  onClick={(e) => {
                    e.stopPropagation()
                    onDeleteChunk(item.section)
                  }}
                  aria-label={`Remove ${item.section.label}`}
                >
                  ✕
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
