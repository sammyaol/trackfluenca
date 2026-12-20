'use client'
import Sidebar from '../components/Sidebar'
import LoadingScreen from '../components/LoadingScreen'
import TrackingSwitch from '../components/TrackingSwitch'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { createBrowserClient } from '@supabase/ssr'

const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)

const fmtEUR = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0)
const DAY = 86400000
const shortUrl = (c: string) => `https://link.kolure.de/r/${c}`

type Klick = { t: number; device: string; referrer: string }
type LinkRow = {
  id: string
  code: string
  short: string
  ziel: string
  creator: string
  handle: string
  klicks: number
  last: number | null
  created: number
  versendet: boolean
  klickList: Klick[]
  orders: number
  umsatz: number
}

const normHandle = (h?: string | null) => {
  const v = (h || '').trim().replace(/^@\s*/, '')
  return v ? '@' + v : ''
}

const ago = (ts: number | null) => {
  if (!ts) return '—'
  const d = Math.floor((Date.now() - ts) / DAY)
  if (d <= 0) return 'heute'
  if (d === 1) return 'gestern'
  if (d < 60) return `vor ${d} Tagen`
  return `vor ${Math.round(d / 30)} Monaten`
}

function Spark({ klicks, days = 14 }: { klicks: Klick[]; days?: number }) {
  const now = Date.now()
  const b = Array.from({ length: days }, () => 0)
  klicks.forEach(k => {
    const d = Math.floor((now - k.t) / DAY)
    if (d >= 0 && d < days) b[days - 1 - d] += 1
  })
  const max = Math.max(...b, 1)
  return (
    <div className="flex items-end gap-[3px] h-9" aria-label={`Klicks pro Tag, letzte ${days} Tage`}>
      {b.map((v, i) => (
        <div key={i} className="flex-1 rounded-[3px] bg-accent/80" style={{ height: v > 0 ? Math.max(12, (v / max) * 100) + '%' : '4px', opacity: v > 0 ? 1 : 0.18 }} />
      ))}
    </div>
  )
}

export default function TrackingLinks() {
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<LinkRow[]>([])
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'genutzt' | 'alle'>('genutzt')
  const [detail, setDetail] = useState<LinkRow | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: s } = await sb.auth.getSession()
    const userId = s.session?.user?.id
    if (!userId) { setLoading(false); return }
    const { data: links } = await sb
      .from('outreach_links')
      .select('id, rabatt_code, short_code, ziel_url, klicks, letzter_klick_am, versendet_am, created_at, creators(name, ig, tt)')
      .eq('user_id', userId)
    const list = links || []
    const ids = list.filter((l: any) => (l.klicks || 0) > 0).map((l: any) => l.id)
    const codes = Array.from(new Set(list.filter((l: any) => (l.klicks || 0) > 0 && l.rabatt_code).flatMap((l: any) => [l.rabatt_code, String(l.rabatt_code).toLowerCase()])))

    const [kl, ord] = await Promise.all([
      ids.length ? sb.from('outreach_link_klicks').select('link_id, created_at, device, referrer').in('link_id', ids).order('created_at', { ascending: false }).limit(5000) : Promise.resolve({ data: [] as any[] }),
      codes.length ? sb.from('shopify_discount_code_orders').select('code, order_id, order_name, amount, cancelled').in('code', codes).limit(5000) : Promise.resolve({ data: [] as any[] }),
    ])

    const byLink = new Map<string, Klick[]>()
    ;(kl.data || []).forEach((k: any) => {
      const a = byLink.get(k.link_id) || []
      a.push({ t: new Date(k.created_at).getTime(), device: k.device || 'unbekannt', referrer: k.referrer || '' })
      byLink.set(k.link_id, a)
    })
    const byCode = new Map<string, { orders: number; umsatz: number }>()
    const seen = new Set<string>()
    ;(ord.data || []).forEach((o: any) => {
      const c = String(o.code || '').toLowerCase()
      const key = c + '|' + (o.order_id || o.order_name)
      if (o.cancelled || seen.has(key)) return
      seen.add(key)
      const v = byCode.get(c) || { orders: 0, umsatz: 0 }
      v.orders += 1; v.umsatz += Number(o.amount) || 0
      byCode.set(c, v)
    })

    setRows(list.map((l: any) => {
      const c = Array.isArray(l.creators) ? l.creators[0] : l.creators
      const code = String(l.rabatt_code || '')
      const o = byCode.get(code.toLowerCase())
      return {
        id: l.id, code, short: l.short_code, ziel: l.ziel_url || '',
        creator: c?.name || 'Ohne Creator', handle: normHandle(c?.ig) || normHandle(c?.tt),
        klicks: l.klicks || 0, last: l.letzter_klick_am ? new Date(l.letzter_klick_am).getTime() : null,
        created: new Date(l.created_at).getTime(), versendet: !!l.versendet_am,
        klickList: byLink.get(l.id) || [], orders: o?.orders || 0, umsatz: o?.umsatz || 0,
      } as LinkRow
    }))
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, '')
    return rows
      .filter(r => (filter === 'alle' ? true : r.klicks > 0))
      .filter(r => !q || r.code.toLowerCase().includes(q) || r.creator.toLowerCase().includes(q) || r.handle.toLowerCase().replace('@', '').includes(q))
      .sort((a, b) => b.klicks - a.klicks || (b.last || 0) - (a.last || 0))
  }, [rows, search, filter])

  const totals = useMemo(() => {
    const used = rows.filter(r => r.klicks > 0)
    return { links: rows.length, used: used.length, klicks: used.reduce((s, r) => s + r.klicks, 0) }
  }, [rows])

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(p => (p === text ? null : p)), 1400) } catch {}
  }

  if (loading) return <LoadingScreen message="Tracking-Links werden geladen..." />

  return (
    <div className="app-shell flex min-h-screen bg-surface-0">
      <Sidebar />
      <main className="flex-1 md:ml-60 min-h-screen pb-24 md:pb-0">
        <div className="border-b border-hairline-soft px-8 py-5 flex items-center justify-between bg-surface-0/80 backdrop-blur-xl sticky top-0 z-20">
          <div>
            <h1 className="text-ink-1 font-semibold text-lg tracking-tight">Tracking</h1>
            <p className="text-ink-3 text-xs mt-0.5">Wer hat seinen Tracking-Link wirklich genutzt</p>
          </div>
          <TrackingSwitch active="links" />
        </div>

        <div className="p-8 space-y-6 max-w-[1500px]">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { l: 'Links mit Klicks', v: `${totals.used} / ${totals.links}`, s: 'alle angelegten Links' },
              { l: 'Klicks gesamt', v: String(totals.klicks), s: 'auf genutzte Links' },
              { l: 'Ø Klicks je genutztem Link', v: totals.used ? String(Math.round(totals.klicks / totals.used)) : '—', s: '' },
            ].map(k => (
              <div key={k.l} className="bg-surface-2 border border-hairline rounded-apple-lg px-5 py-4 shadow-apple-sm">
                <div className="text-ink-3 text-[11px] font-medium uppercase tracking-wide">{k.l}</div>
                <div className="text-ink-1 text-2xl font-bold mt-1.5">{k.v}</div>
                <div className="text-ink-4 text-xs mt-0.5">{k.s || ' '}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, @Handle oder Code suchen…" className="w-full bg-surface-0 border border-hairline rounded-apple-sm px-3.5 py-2.5 text-sm text-ink-1 placeholder:text-ink-4" />
            </div>
            <div className="flex gap-2">
              {([['genutzt', `Mit Klicks ${totals.used}`], ['alle', `Alle Links ${totals.links}`]] as const).map(([id, label]) => (
                <button key={id} onClick={() => setFilter(id)} className={`px-3 py-1.5 rounded-full text-xs font-medium border ${filter === id ? 'bg-accent text-white border-accent' : 'bg-surface-0 text-ink-2 border-hairline hover:border-accent/40'}`}>{label}</button>
              ))}
            </div>
          </div>

          {visible.length === 0 ? (
            <div className="bg-surface-2 border border-hairline rounded-apple-lg py-16 text-center text-ink-3 text-sm">Keine Links gefunden.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {visible.map(r => (
                <div key={r.id} onClick={() => setDetail(r)} className="cursor-pointer bg-surface-2 border border-hairline rounded-apple-lg p-5 shadow-apple-sm hover:shadow-apple hover:border-accent/40 transition-shadow">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-ink-1 font-semibold text-sm truncate">{r.creator}</div>
                      <div className="text-ink-3 text-xs mt-0.5 truncate">{r.handle || '—'}</div>
                    </div>
                    {r.code && <span className="font-mono text-xs font-semibold text-accent bg-accent-soft rounded-[9px] px-2.5 py-1">{r.code}</span>}
                  </div>
                  <div className="mt-4 flex items-end justify-between gap-4">
                    <div>
                      <div className="text-ink-1 text-3xl font-bold leading-none">{r.klicks}</div>
                      <div className="text-ink-3 text-xs mt-1.5">Klicks · letzter {ago(r.last)}</div>
                    </div>
                    <div className="w-28"><Spark klicks={r.klickList} /></div>
                  </div>
                  <div className="mt-4 pt-3.5 border-t border-hairline flex items-center justify-between gap-3 text-xs">
                    <div className="text-ink-3 min-w-0">
                      <span className="text-ink-1 font-semibold">{r.orders}</span> Bestellungen mit Code · <span className="text-ink-1 font-semibold">{fmtEUR(r.umsatz)}</span>
                    </div>
                    <button onClick={e => { e.stopPropagation(); copy(shortUrl(r.short)) }} className="shrink-0 text-accent font-medium">{copied === shortUrl(r.short) ? 'kopiert' : 'Link kopieren'}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="text-ink-4 text-xs">Hier stehen nur die Tracking-Links (Klicks auf den Kurzlink). Die Bestellungen gehören zum Rabattcode des Links und können auch ohne Link-Klick entstanden sein. Die Umsätze aller Codes stehen unter „Rabattcodes“.</p>
        </div>
      </main>

      {detail && (() => {
        const dev = new Map<string, number>()
        detail.klickList.forEach(k => dev.set(k.device, (dev.get(k.device) || 0) + 1))
        const days = new Map<string, number>()
        detail.klickList.forEach(k => { const d = new Date(k.t).toLocaleDateString('de-DE'); days.set(d, (days.get(d) || 0) + 1) })
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end" onClick={() => setDetail(null)}>
            <div className="w-full max-w-md bg-surface-0 h-full overflow-y-auto shadow-apple-lg border-l border-hairline" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-5 border-b border-hairline flex items-start justify-between sticky top-0 bg-surface-0">
                <div>
                  <div className="text-ink-1 font-semibold">{detail.creator} <span className="text-ink-3 font-normal text-sm">{detail.handle}</span></div>
                  <div className="font-mono text-xs text-ink-3 mt-1 break-all">{shortUrl(detail.short)}</div>
                </div>
                <button onClick={() => setDetail(null)} className="text-ink-3 hover:text-ink-1 text-xl leading-none px-2">×</button>
              </div>
              <div className="p-6 space-y-5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{detail.klicks}</div><div className="text-ink-3 text-xs">Klicks gesamt</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{ago(detail.last)}</div><div className="text-ink-3 text-xs">letzter Klick</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{detail.orders}</div><div className="text-ink-3 text-xs">Bestellungen mit Code {detail.code}</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{fmtEUR(detail.umsatz)}</div><div className="text-ink-3 text-xs">Umsatz mit Code</div></div>
                </div>
                <div className="text-ink-3 text-xs bg-surface-2 border border-hairline rounded-apple p-3.5 break-all">Ziel: {detail.ziel || '—'} · angelegt am {new Date(detail.created).toLocaleDateString('de-DE')}</div>
                <div>
                  <div className="text-ink-1 text-sm font-semibold mb-2">Geräte</div>
                  <div className="border border-hairline rounded-apple overflow-hidden">
                    {Array.from(dev.entries()).sort((a, b) => b[1] - a[1]).map(([d, n]) => (
                      <div key={d} className="flex justify-between px-4 py-2.5 text-sm border-b border-hairline-soft last:border-0"><span className="text-ink-1">{d}</span><span className="text-ink-1 font-semibold">{n}</span></div>
                    ))}
                    {dev.size === 0 && <div className="px-4 py-3 text-ink-4 text-sm">Keine Daten.</div>}
                  </div>
                </div>
                <div>
                  <div className="text-ink-1 text-sm font-semibold mb-2">Klicks pro Tag</div>
                  <div className="border border-hairline rounded-apple overflow-hidden max-h-72 overflow-y-auto">
                    {Array.from(days.entries()).map(([d, n]) => (
                      <div key={d} className="flex justify-between px-4 py-2.5 text-sm border-b border-hairline-soft last:border-0"><span className="text-ink-2">{d}</span><span className="text-ink-1 font-semibold">{n}</span></div>
                    ))}
                    {days.size === 0 && <div className="px-4 py-3 text-ink-4 text-sm">Keine Klicks.</div>}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
