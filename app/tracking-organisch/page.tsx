'use client'
import Sidebar from '../components/Sidebar'
import LoadingScreen from '../components/LoadingScreen'
import TrackingSwitch from '../components/TrackingSwitch'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { createBrowserClient } from '@supabase/ssr'

const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)

type Video = {
  id: string; creator_id: string; url: string; platform: string | null; author: string | null; caption: string | null
  views: number; likes: number; comments: number; shares: number; post_datum: string | null; cover_url: string | null
  code_genannt: boolean; fetched_at: string
}
type Creator = { id: string; name: string; ig?: string; tt?: string }

const nf = (n: number) => new Intl.NumberFormat('de-DE').format(n || 0)
const short = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' Mio.' : n >= 1e4 ? Math.round(n / 1000) + ' Tsd.' : n >= 1e3 ? (n / 1000).toFixed(1).replace('.', ',') + ' Tsd.' : String(n))
const handle = (c?: Creator) => { const v = ((c?.ig || c?.tt || '') as string).trim().replace(/^@\s*/, ''); return v ? '@' + v : '' }

// Bild im Browser auf max. 540 px Breite verkleinern (spart Speicher) und mittig auf 9:16 zuschneiden
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file)
  const ratio = 9 / 16
  let sw = bmp.width, sh = bmp.height, sx = 0, sy = 0
  if (sw / sh > ratio) { sw = Math.round(sh * ratio); sx = Math.round((bmp.width - sw) / 2) } else { sh = Math.round(sw / ratio); sy = Math.round((bmp.height - sh) / 2) }
  const w = Math.min(540, sw), h = Math.round(w / ratio)
  const c = document.createElement('canvas'); c.width = w; c.height = h
  c.getContext('2d')!.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h)
  return c.toDataURL('image/jpeg', 0.82)
}

export default function Organisch() {
  const [loading, setLoading] = useState(true)
  const [videos, setVideos] = useState<Video[]>([])
  const [creators, setCreators] = useState<Creator[]>([])
  const [token, setToken] = useState('')
  const [link, setLink] = useState('')
  const [creatorId, setCreatorId] = useState('')
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [manual, setManual] = useState(false)
  const [mv, setMv] = useState('')
  const [ml, setMl] = useState('')
  const [search, setSearch] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: s } = await sb.auth.getSession()
    const t = s.session?.access_token || ''
    setToken(t)
    if (!t) { setLoading(false); return }
    const h = { authorization: 'Bearer ' + t }
    const [v, c] = await Promise.all([
      fetch('/api/creator-videos', { headers: h }).then(r => r.json()).catch(() => []),
      fetch('/api/creators?type=all', { headers: h }).then(r => r.json()).catch(() => []),
    ])
    setVideos(Array.isArray(v) ? v : [])
    setCreators(Array.isArray(c) ? c : [])
    setLoading(false)
  }, [])
  useEffect(() => { load() }, [load])

  const h = useMemo(() => ({ authorization: 'Bearer ' + token, 'content-type': 'application/json' }), [token])

  const add = async () => {
    if (!link.trim() || adding) return
    setAdding(true); setErr(null)
    const urls = link.split(/\s+/).map(x => x.trim()).filter(Boolean)
    const errors: string[] = []
    for (const url of urls) {
      const manualBody = manual && mv.trim() !== '' && ml.trim() !== '' ? { views: Number(mv.replace(/\./g, '')), likes: Number(ml.replace(/\./g, '')) } : undefined
      const r = await fetch('/api/creator-videos', { method: 'POST', headers: h, body: JSON.stringify({ url, creator_id: creatorId || undefined, manual: manualBody }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { errors.push(j.error || 'Fehler'); if (j.manual_possible) setManual(true) }
      else setVideos(p => [j, ...p])
    }
    if (errors.length) setErr(errors.join(' · ')); else { setLink(''); setMv(''); setMl(''); setManual(false) }
    setAdding(false)
  }

  const patch = async (id: string, body: any) => {
    setBusy(id)
    const r = await fetch('/api/creator-videos', { method: 'PATCH', headers: h, body: JSON.stringify({ id, ...body }) })
    const j = await r.json().catch(() => ({}))
    if (r.ok) setVideos(p => p.map(v => (v.id === id ? j : v))); else setErr(j.error || 'Fehler')
    setBusy(null)
  }
  const remove = async (id: string) => {
    if (!confirm('Video aus der Liste entfernen?')) return
    await fetch('/api/creator-videos?id=' + id, { method: 'DELETE', headers: h })
    setVideos(p => p.filter(v => v.id !== id))
  }

  // Gruppiert je Creator; Ranking nach dem meistgelikten Video, Videos bleiben beim Creator
  const groups = useMemo(() => {
    const cmap = new Map(creators.map(c => [c.id, c]))
    const g = new Map<string, Video[]>()
    videos.forEach(v => { const a = g.get(v.creator_id) || []; a.push(v); g.set(v.creator_id, a) })
    const q = search.trim().toLowerCase().replace(/^@/, '')
    return Array.from(g.entries())
      .map(([id, vs]) => ({ id, creator: cmap.get(id), vs: [...vs].sort((a, b) => b.likes - a.likes), top: Math.max(...vs.map(v => v.likes)), likes: vs.reduce((s, v) => s + v.likes, 0), views: vs.reduce((s, v) => s + v.views, 0) }))
      .filter(x => !q || (x.creator?.name || '').toLowerCase().includes(q) || handle(x.creator).toLowerCase().replace('@', '').includes(q))
      .sort((a, b) => b.top - a.top)
  }, [videos, creators, search])

  if (loading) return <LoadingScreen message="Videos werden geladen..." />

  return (
    <div className="app-shell flex min-h-screen bg-surface-0">
      <Sidebar />
      <main className="flex-1 md:ml-60 min-h-screen pb-24 md:pb-0">
        <div className="border-b border-hairline-soft px-8 py-5 flex items-center justify-between bg-surface-0/80 backdrop-blur-xl sticky top-0 z-20">
          <div>
            <h1 className="text-ink-1 font-semibold text-lg tracking-tight">Tracking</h1>
            <p className="text-ink-3 text-xs mt-0.5">Videos ohne Code: Wer hat organisch gezogen (Ranking nach Likes)</p>
          </div>
          <TrackingSwitch active="organisch" />
        </div>

        <div className="p-8 space-y-6 max-w-[1500px]">
          {/* Video-Link einfuegen */}
          <div className="bg-surface-2 border border-hairline rounded-apple-lg p-5 shadow-apple-sm">
            <div className="text-ink-1 text-sm font-semibold mb-3">Video hinzufügen</div>
            <div className="flex flex-wrap gap-3">
              <input value={link} onChange={e => setLink(e.target.value)} onKeyDown={e => e.key === 'Enter' && add()} placeholder="TikTok- oder Instagram-Link einfügen (mehrere mit Leerzeichen)…" className="flex-1 min-w-[280px] bg-surface-0 border border-hairline rounded-apple-sm px-3.5 py-2.5 text-sm text-ink-1 placeholder:text-ink-4" />
              <select value={creatorId} onChange={e => setCreatorId(e.target.value)} className="min-w-[220px] bg-surface-0 border border-hairline rounded-apple-sm px-3 py-2.5 text-sm text-ink-1">
                <option value="">Creator automatisch erkennen</option>
                {[...creators].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'de')).map(c => <option key={c.id} value={c.id}>{c.name} {handle(c)}</option>)}
              </select>
              <button onClick={add} disabled={adding || !link.trim()} className="px-4 py-2.5 rounded-apple-sm text-sm font-medium bg-accent text-white disabled:opacity-50">{adding ? 'Lädt…' : 'Hinzufügen'}</button>
            </div>
            {err && <div className="text-red-500 text-xs mt-2.5">{err}</div>}
            {manual && (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-ink-3">
                <span>Zahlen von Hand eintragen (aus der App abschreiben), dann „Hinzufügen":</span>
                <input value={mv} onChange={e => setMv(e.target.value)} inputMode="numeric" placeholder="Aufrufe" className="w-32 bg-surface-0 border border-hairline rounded-apple-sm px-3 py-2 text-sm text-ink-1" />
                <input value={ml} onChange={e => setMl(e.target.value)} inputMode="numeric" placeholder="Likes" className="w-32 bg-surface-0 border border-hairline rounded-apple-sm px-3 py-2 text-sm text-ink-1" />
              </div>
            )}
            <div className="text-ink-4 text-xs mt-2.5">Das Tool holt Aufrufe, Likes und das Titelbild und ordnet das Video dem Creator zu (über den Handle, sonst oben auswählen).</div>
          </div>

          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Creator suchen…" className="w-full max-w-sm bg-surface-0 border border-hairline rounded-apple-sm px-3.5 py-2.5 text-sm text-ink-1 placeholder:text-ink-4" />

          {groups.length === 0 ? (
            <div className="bg-surface-2 border border-hairline rounded-apple-lg py-16 text-center text-ink-3 text-sm">Noch keine Videos. Link oben einfügen.</div>
          ) : (
            <div className="space-y-5">
              {groups.map((g, i) => (
                <div key={g.id} className="bg-surface-2 border border-hairline rounded-apple-lg p-5 shadow-apple-sm">
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="text-[11px] font-bold text-accent bg-accent-soft rounded-full px-2 py-0.5">#{i + 1}</span>
                      <div className="min-w-0">
                        <div className="text-ink-1 font-semibold text-sm truncate">{g.creator?.name || 'Unbekannt'}</div>
                        <div className="text-ink-3 text-xs truncate">{handle(g.creator) || '—'}</div>
                      </div>
                    </div>
                    <div className="text-xs text-ink-3 text-right shrink-0">
                      <span className="text-ink-1 font-semibold">{g.vs.length}</span> Video{g.vs.length === 1 ? '' : 's'} · <span className="text-ink-1 font-semibold">{nf(g.likes)}</span> Likes · <span className="text-ink-1 font-semibold">{short(g.views)}</span> Aufrufe
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                    {g.vs.map(v => (
                      <div key={v.id} className="group">
                        <a href={v.url} target="_blank" rel="noreferrer" className="block relative aspect-[9/16] rounded-apple overflow-hidden bg-surface-3 border border-hairline">
                          {v.cover_url ? <img src={v.cover_url} alt="" className="w-full h-full object-cover" loading="lazy" /> : <div className="w-full h-full flex items-center justify-center text-ink-4 text-xs">kein Bild</div>}
                          <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/75 to-transparent text-white text-[11px] font-semibold flex items-center justify-between">
                            <span>▶ {short(v.views)}</span><span>♥ {short(v.likes)}</span>
                          </div>
                          <span className="absolute top-2 left-2 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-white/90 text-slate-700">{v.platform === 'instagram' ? 'IG' : 'TikTok'}</span>
                        </a>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-3">
                          <span>{v.post_datum ? new Date(v.post_datum).toLocaleDateString('de-DE') : '—'}</span>
                          <span className="flex gap-2 opacity-0 group-hover:opacity-100">
                            <button disabled={busy === v.id} onClick={() => patch(v.id, { refresh: true })} className="text-accent">{busy === v.id ? '…' : 'neu laden'}</button>
                            <label className="text-accent cursor-pointer">Bild
                              <input type="file" accept="image/*" data-cover-upload={v.id} className="hidden" onChange={async e => { const f = e.target.files?.[0]; if (f) patch(v.id, { cover_data: await shrink(f) }); e.target.value = '' }} />
                            </label>
                            <button onClick={() => remove(v.id)} className="text-red-500">entfernen</button>
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="text-ink-4 text-xs">Sortierung: Creator mit dem meistgelikten Video stehen oben, ihre Videos bleiben zusammen und sind selbst nach Likes geordnet. „neu laden“ aktualisiert Aufrufe und Likes.</p>
        </div>
      </main>
    </div>
  )
}
