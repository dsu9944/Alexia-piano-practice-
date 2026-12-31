import { useEffect, useRef, useState } from 'react'
import type { PracticeSection } from '../types'
import { BUILT_IN_CHUNK_TEMPLATES } from '../data/chunkTemplates'
import { SONGS } from '../data/pieces'
import { browserChunkKey } from '../lib/chunkKeys'
import { getAllPiecePracticeSections } from '../lib/storage'

function clean(list: PracticeSection[]): PracticeSection[] {
  return list.map((s) => ({
    id: s.id,
    label: s.label,
    youtubeStartSec: s.youtubeStartSec,
    youtubeEndSec: s.youtubeEndSec,
    ...(s.handTimings ? { handTimings: s.handTimings } : {}),
  }))
}

/** Build the content of src/data/chunkTemplates.ts from built-in + browser-saved chunks. */
export async function buildTemplateFile(): Promise<string> {
  const rows = await getAllPiecePracticeSections()
  const byKey = new Map(rows.map((r) => [r.pieceId, r]))
  const out: Record<string, PracticeSection[]> = {}
  const keys: string[] = []
  for (const song of SONGS) {
    for (const h of song.hands) keys.push(`${song.id}::${h.hand}`)
  }
  for (const k of Object.keys(BUILT_IN_CHUNK_TEMPLATES)) if (!keys.includes(k)) keys.push(k)

  for (const key of keys) {
    const builtIn = BUILT_IN_CHUNK_TEMPLATES[key] ?? []
    const saved = key.startsWith('cradle-song::') ? byKey.get(key) : byKey.get(browserChunkKey(key))
    if (saved) {
      const ids = new Set(saved.sections.map((s) => s.id))
      const gone = new Set(saved.removedBuiltInIds ?? [])
      out[key] = clean([...saved.sections, ...builtIn.filter((s) => !ids.has(s.id) && !gone.has(s.id))])
      continue
    }
    if (builtIn.length) {
      out[key] = clean(builtIn)
      continue
    }
    if (key.startsWith('cradle-song::')) {
      // Cradle Song hands not changed yet: start from the shared Cradle Song sections.
      for (const k of ['cradle-song', 'cradle-song-rh', 'cradle-song-both', 'cradle-song-lh']) {
        const r = byKey.get(k)
        if (r?.sections?.length) {
          out[key] = clean(r.sections)
          break
        }
      }
      continue
    }
    // Other songs: include the old saved template for that piece/hand, if any.
    const song = SONGS.find((s) => key.startsWith(s.id + '::'))
    const hand = song?.hands.find((h) => `${song.id}::${h.hand}` === key)
    const old = hand ? byKey.get(hand.pieceId) : undefined
    if (old?.sections?.length) out[key] = clean(old.sections)
  }

  const body = Object.entries(out)
    .filter(([, v]) => v.length > 0)
    .map(([k, v]) => {
      const lines = v.map(
        (s) =>
          `    { id: ${JSON.stringify(s.id)}, label: ${JSON.stringify(s.label)}, youtubeStartSec: ${s.youtubeStartSec}, youtubeEndSec: ${s.youtubeEndSec}${s.handTimings ? ', handTimings: ' + JSON.stringify(s.handTimings) : ''} },`,
      )
      return `  ${JSON.stringify(k)}: [\n${lines.join('\n')}\n  ],`
    })
    .join('\n')

  return `import type { PracticeSection } from '../types'\n\n/**\n * Built-in chunk templates, bundled into the published page so they are the same on every\n * device and survive clearing the browser. Key: \`\${songId}::\${hand}\` (hand = lh | rh | both).\n * To update: in the app tap "Export templates (for GitHub)", replace this file with the\n * exported content, commit to main, rebuild and republish.\n */\nexport const BUILT_IN_CHUNK_TEMPLATES: Record<string, PracticeSection[]> = {\n${body}\n}\n\nexport function builtInChunks(key: string): PracticeSection[] | null {\n  const list = BUILT_IN_CHUNK_TEMPLATES[key]\n  return list && list.length > 0 ? list.map((s) => ({ ...s })) : null\n}\n`
}

export function TemplateExport() {
  const [msg, setMsg] = useState<string | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const handleExport = async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }

    try {
      const content = await buildTemplateFile()
      let downloaded = false

      try {
        const blob = new Blob([content], { type: 'text/plain' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'chunkTemplates.ts'
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 2000)
        downloaded = true
      } catch {
        // Download failed, attempt fallback
      }

      if (downloaded) {
        setMsg('Downloaded chunkTemplates.ts.')
      } else {
        await navigator.clipboard.writeText(content)
        setMsg('Copied chunkTemplates.ts to clipboard.')
      }
    } catch (err) {
      console.error(err)
      setMsg('Could not export templates.')
    }

    timerRef.current = setTimeout(() => {
      setMsg(null)
    }, 4000)
  }

  return (
    <div className="template-export-container">
      <button
        type="button"
        className="btn secondary template-export-btn"
        onClick={() => void handleExport()}
      >
        Export templates
      </button>
      {msg && (
        <p className="hint template-export-status" role="status">
          {msg}
        </p>
      )}
    </div>
  )
}
