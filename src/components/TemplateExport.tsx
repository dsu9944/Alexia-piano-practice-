import { useState } from 'react'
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
          `    { id: ${JSON.stringify(s.id)}, label: ${JSON.stringify(s.label)}, youtubeStartSec: ${s.youtubeStartSec}, youtubeEndSec: ${s.youtubeEndSec} },`,
      )
      return `  ${JSON.stringify(k)}: [\n${lines.join('\n')}\n  ],`
    })
    .join('\n')

  return `import type { PracticeSection } from '../types'\n\n/**\n * Built-in chunk templates, bundled into the published page so they are the same on every\n * device and survive clearing the browser. Key: \`\${songId}::\${hand}\` (hand = lh | rh | both).\n * To update: in the app tap "Export templates (for GitHub)", replace this file with the\n * exported content, commit to main, rebuild and republish.\n */\nexport const BUILT_IN_CHUNK_TEMPLATES: Record<string, PracticeSection[]> = {\n${body}\n}\n\nexport function builtInChunks(key: string): PracticeSection[] | null {\n  const list = BUILT_IN_CHUNK_TEMPLATES[key]\n  return list && list.length > 0 ? list.map((s) => ({ ...s })) : null\n}\n`
}

export function TemplateExport() {
  const [text, setText] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)

  const make = async () => {
    try {
      setText(await buildTemplateFile())
      setMsg(null)
    } catch (err) {
      console.error(err)
      setMsg('Could not read saved chunks.')
    }
  }

  const copy = async () => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setMsg('Copied. Paste it into src/data/chunkTemplates.ts on GitHub.')
    } catch {
      setMsg('Copy did not work here — use Download instead, or select the text and copy it.')
    }
  }

  const download = () => {
    if (!text) return
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'chunkTemplates.ts'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    setMsg('Downloaded chunkTemplates.ts.')
  }

  return (
    <details className="template-export card">
      <summary className="template-export-summary">Export templates (for GitHub)</summary>
      <p className="hint" style={{ marginTop: '0.5rem' }}>
        Chunks saved here stay in this browser straight away. To keep them with the app so every
        device has them, export the templates and replace src/data/chunkTemplates.ts in the GitHub
        repo, then republish. Nothing in this browser is changed by exporting.
      </p>
      <div className="template-export-actions">
        <button type="button" className="btn primary" onClick={() => void make()}>
          Prepare export
        </button>
        {text && (
          <>
            <button type="button" className="btn secondary" onClick={() => void copy()}>
              Copy
            </button>
            <button type="button" className="btn secondary" onClick={download}>
              Download
            </button>
          </>
        )}
      </div>
      {msg && (
        <p className="hint" role="status">
          {msg}
        </p>
      )}
      {text && (
        <textarea className="template-export-text" readOnly value={text} rows={12}
          aria-label="Exported template file" onFocus={(e) => e.currentTarget.select()} />
      )}
    </details>
  )
}
