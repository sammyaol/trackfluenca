'use client'
import Sidebar from '../components/Sidebar'
import LoadingScreen from '../components/LoadingScreen'
import TrackingSwitch from '../components/TrackingSwitch'
import { useState, useEffect, useMemo, useCallback } from 'react'
import { createBrowserClient } from '@supabase/ssr'

const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)

const fmtEUR = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n || 0)
const fmtEUR2 = (n: number) => new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(n || 0)
const DAY = 86400000

type Order = { key: string; name: string; date: number; amount: number }
type CodeRow = {
  code: string
  creators: { id: string; name: string; handle: string }[]
  links: number
  klicks: number
  orders: Order[] // nur gueltige (nicht stornierte), dedupliziert
  cancelled: number
  shopifyUsage: number | null
  status: string | null
}

const RANGES = [
  { id: 'all', label: 'Gesamt', days: 0 },
  { id: '7', label: '7 Tage', days: 7 },
  { id: '30', label: '30 Tage', days: 30 },
  { id: '90', label: '90 Tage', days: 90 },
]

const SORTS = [
  { id: 'umsatz', label: 'Umsatz' },
  { id: 'bestellungen', label: 'Bestellungen' },
  { id: 'aov', label: 'Ø Bestellwert' },
  { id: 'letzte', label: 'Letzte Bestellung' },
  { id: 'name', label: 'Name A–Z' },
]

const FILTERS = [
  { id: 'alle', label: 'Alle' },
  { id: 'aktiv', label: 'Läuft (letzte 14 Tage)' },
  { id: 'schlafend', label: 'Eingeschlafen' },
  { id: 'leer', label: 'Keine Bestellung' },
]

const normHandle = (h?: string | null) => {
  const v = (h || '').trim().replace(/^@/, '')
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

const minAgo = (iso: string | null) => {
  if (!iso) return null
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return 'gerade eben'
  if (m < 60) return `vor ${m} Min.`
  const h = Math.round(m / 60)
  if (h < 24) return `vor ${h} Std.`
  return `vor ${Math.round(h / 24)} Tagen`
}

// Holt alle Zeilen einer Tabelle seitenweise (Supabase liefert pro Abfrage max. 1000)
async function fetchAll(table: string, columns: string) {
  const out: any[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from(table).select(columns).order('id', { ascending: true }).range(from, from + 999)
    if (error || !data) break
    out.push(...data)
    if (data.length < 1000) break
  }
  return out
}

function Spark({ orders, weeks = 10 }: { orders: Order[]; weeks?: number }) {
  const now = Date.now()
  const buckets = Array.from({ length: weeks }, () => 0)
  orders.forEach(o => {
    const w = Math.floor((now - o.date) / (7 * DAY))
    if (w >= 0 && w < weeks) buckets[weeks - 1 - w] += o.amount
  })
  const max = Math.max(...buckets, 1)
  return (
    <div className="flex items-end gap-[3px] h-9" aria-label="Umsatz pro Woche, letzte 10 Wochen">
      {buckets.map((v, i) => (
        <div key={i} className="flex-1 rounded-[3px] bg-accent/80" style={{ height: v > 0 ? Math.max(12, (v / max) * 100) + '%' : '4px', opacity: v > 0 ? 1 : 0.18 }} />
      ))}
    </div>
  )
}

export default function Tracking() {
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<CodeRow[]>([])
  const [syncedAt, setSyncedAt] = useState<string | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [range, setRange] = useState('all')
  const [filter, setFilter] = useState('alle')
  const [sort, setSort] = useState('umsatz')
  const [detail, setDetail] = useState<CodeRow | null>(null)
  const [copied, setCopied] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data: s } = await sb.auth.getSession()
    const userId = s.session?.user?.id
    if (!userId) { setLoading(false); return }
    const [{ data: links }, orderRows, { data: stats }] = await Promise.all([
      sb.from('outreach_links').select('id, creator_id, rabatt_code, klicks, creators(name, ig, tt)').eq('user_id', userId),
      fetchAll('shopify_discount_code_orders', 'id, code, order_id, order_name, order_date, amount, cancelled'),
      sb.from('shopify_discount_code_stats').select('code, usage_count, status, synced_at'),
    ])

    const map = new Map<string, CodeRow>()
    ;(links || []).forEach((l: any) => {
      const code = (l.rabatt_code || '').trim().toLowerCase()
      if (!code) return
      let r = map.get(code)
      if (!r) { r = { code, creators: [], links: 0, klicks: 0, orders: [], cancelled: 0, shopifyUsage: null, status: null }; map.set(code, r) }
      r.links += 1
      r.klicks += l.klicks || 0
      const c = Array.isArray(l.creators) ? l.creators[0] : l.creators
      if (c && !r.creators.some(x => x.id === l.creator_id)) {
        r.creators.push({ id: l.creator_id, name: c.name || 'Unbekannt', handle: normHandle(c.ig) || normHandle(c.tt) })
      }
    })

    // Bestellungen je Code: dedupliziert ueber Bestell-ID, Stornos getrennt
    const seen = new Set<string>()
    orderRows.forEach((o: any) => {
      const code = (o.code || '').trim().toLowerCase()
      const r = map.get(code)
      if (!r) return
      const key = code + '|' + (o.order_id || o.order_name)
      if (seen.has(key)) return
      seen.add(key)
      if (o.cancelled) { r.cancelled += 1; return }
      r.orders.push({ key, name: o.order_name || '', date: new Date(o.order_date).getTime(), amount: Number(o.amount) || 0 })
    })
    map.forEach(r => r.orders.sort((a, b) => b.date - a.date))

    let latest: string | null = null
    ;(stats || []).forEach((d: any) => {
      const r = map.get((d.code || '').toLowerCase())
      if (r) { r.shopifyUsage = d.usage_count ?? null; r.status = d.status ?? null }
      if (d.synced_at && (!latest || d.synced_at > latest)) latest = d.synced_at
    })

    setRows(Array.from(map.values()))
    setSyncedAt(latest)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  const syncNow = async () => {
    if (syncing) return
    setSyncing(true); setSyncError(null)
    try {
      const { data } = await sb.auth.getSession()
      const res = await fetch('/api/shopify-sync', { method: 'POST', headers: { authorization: 'Bearer ' + (data.session?.access_token || '') } })
      if (!res.ok) { const d = await res.json().catch(() => ({})); setSyncError(d.error || 'Sync fehlgeschlagen'); return }
      await load()
    } catch { setSyncError('Sync fehlgeschlagen') } finally { setSyncing(false) }
  }

  const rangeDays = RANGES.find(r => r.id === range)!.days

  // Kennzahlen je Code im gewaehlten Zeitraum
  const computed = useMemo(() => {
    const since = rangeDays ? Date.now() - rangeDays * DAY : 0
    return rows.map(r => {
      const inRange = r.orders.filter(o => o.date >= since)
      const umsatz = inRange.reduce((s, o) => s + o.amount, 0)
      const last = r.orders[0]?.date ?? null
      const state: 'aktiv' | 'schlafend' | 'leer' = !last ? 'leer' : (Date.now() - last <= 14 * DAY ? 'aktiv' : 'schlafend')
      return { r, umsatz, best: inRange.length, aov: inRange.length ? umsatz / inRange.length : 0, last, state, inRange }
    })
  }, [rows, rangeDays])

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase().replace(/^@/, '')
    let list = computed.filter(c => {
      if (filter === 'aktiv' && c.state !== 'aktiv') return false
      if (filter === 'schlafend' && c.state !== 'schlafend') return false
      if (filter === 'leer' && c.best > 0) return false
      if (!q) return true
      return c.r.code.includes(q) || c.r.creators.some(x => x.name.toLowerCase().includes(q) || x.handle.toLowerCase().replace('@', '').includes(q))
    })
    const cmp: Record<string, (a: any, b: any) => number> = {
      umsatz: (a, b) => b.umsatz - a.umsatz || b.best - a.best,
      bestellungen: (a, b) => b.best - a.best || b.umsatz - a.umsatz,
      aov: (a, b) => b.aov - a.aov,
      letzte: (a, b) => (b.last || 0) - (a.last || 0),
      name: (a, b) => (a.r.creators[0]?.name || a.r.code).localeCompare(b.r.creators[0]?.name || b.r.code, 'de'),
    }
    list = [...list].sort(cmp[sort])
    return list
  }, [computed, search, filter, sort])

  const totals = useMemo(() => {
    const umsatz = computed.reduce((s, c) => s + c.umsatz, 0)
    const best = computed.reduce((s, c) => s + c.best, 0)
    return { umsatz, best, aov: best ? umsatz / best : 0, mitUmsatz: computed.filter(c => c.best > 0).length, codes: computed.length }
  }, [computed])

  const copy = async (code: string) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(p => (p === code ? null : p)), 1400) } catch {}
  }

  if (loading) return <LoadingScreen message="Tracking wird geladen..." />

  const stateBadge = (s: string) =>
    s === 'aktiv' ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-500">Läuft</span>
    : s === 'schlafend' ? <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-950 text-amber-400">Eingeschlafen</span>
    : <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-surface-3 text-ink-3">Keine Bestellung</span>

  return (
    <div className="app-shell flex min-h-screen bg-surface-0">
      <Sidebar />
      <main className="flex-1 md:ml-60 min-h-screen pb-24 md:pb-0">
        <div className="border-b border-hairline-soft px-8 py-5 flex items-center justify-between bg-surface-0/80 backdrop-blur-xl sticky top-0 z-20">
          <div>
            <h1 className="text-ink-1 font-semibold text-lg tracking-tight">Tracking</h1>
            <p className="text-ink-3 text-xs mt-0.5">Welche Rabattcodes haben funktioniert{syncedAt ? ` · Shopify-Stand ${minAgo(syncedAt)}` : ''}</p>
          </div>
          <div className="flex items-center gap-3">
            <TrackingSwitch active="codes" />
            {syncError && <span className="text-red-400 text-xs">{syncError}</span>}
            <button onClick={syncNow} disabled={syncing} className="px-3.5 py-2 rounded-apple-sm text-xs font-medium border border-hairline bg-surface-0 text-ink-2 hover:text-ink-1 hover:border-accent/40 disabled:opacity-60">
              {syncing ? 'Aktualisiert…' : 'Aktualisieren'}
            </button>
          </div>
        </div>

        <div className="p-8 space-y-6 max-w-[1500px]">
          {/* Kurzblick */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { l: 'Umsatz mit Codes', v: fmtEUR(totals.umsatz), s: RANGES.find(r => r.id === range)!.label },
              { l: 'Bestellungen', v: String(totals.best), s: 'ohne Stornos' },
              { l: 'Ø Bestellwert', v: fmtEUR2(totals.aov), s: 'über alle Codes' },
              { l: 'Codes mit Bestellung', v: `${totals.mitUmsatz} / ${totals.codes}`, s: 'im Zeitraum' },
            ].map(k => (
              <div key={k.l} className="bg-surface-2 border border-hairline rounded-apple-lg px-5 py-4 shadow-apple-sm">
                <div className="text-ink-3 text-[11px] font-medium uppercase tracking-wide">{k.l}</div>
                <div className="text-ink-1 text-2xl font-bold mt-1.5">{k.v}</div>
                <div className="text-ink-4 text-xs mt-0.5">{k.s}</div>
              </div>
            ))}
          </div>

          {/* Suche, Zeitraum, Filter, Sortierung */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-4" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
              <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Code, Name oder @Handle suchen…" className="w-full bg-surface-0 border border-hairline rounded-apple-sm pl-10 pr-3 py-2.5 text-sm text-ink-1 placeholder:text-ink-4" />
            </div>
            <div className="flex bg-surface-3 rounded-apple-sm p-1">
              {RANGES.map(r => (
                <button key={r.id} onClick={() => setRange(r.id)} className={`px-3 py-1.5 rounded-[9px] text-xs font-medium ${range === r.id ? 'bg-surface-0 text-ink-1 shadow-apple-sm' : 'text-ink-3 hover:text-ink-1'}`}>{r.label}</button>
              ))}
            </div>
            <select value={sort} onChange={e => setSort(e.target.value)} className="bg-surface-0 border border-hairline rounded-apple-sm px-3 py-2.5 text-sm text-ink-1">
              {SORTS.map(s => <option key={s.id} value={s.id}>Sortieren: {s.label}</option>)}
            </select>
          </div>
          <div className="flex flex-wrap gap-2 -mt-2">
            {FILTERS.map(f => {
              const n = f.id === 'alle' ? computed.length : f.id === 'leer' ? computed.filter(c => c.best === 0).length : computed.filter(c => c.state === f.id).length
              return (
                <button key={f.id} onClick={() => setFilter(f.id)} className={`px-3 py-1.5 rounded-full text-xs font-medium border ${filter === f.id ? 'bg-accent text-white border-accent' : 'bg-surface-0 text-ink-2 border-hairline hover:border-accent/40'}`}>
                  {f.label} <span className={filter === f.id ? 'opacity-80' : 'text-ink-4'}>{n}</span>
                </button>
              )
            })}
          </div>

          {/* Karten */}
          {visible.length === 0 ? (
            <div className="bg-surface-2 border border-hairline rounded-apple-lg py-16 text-center text-ink-3 text-sm">Keine Codes gefunden.</div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {visible.map((c, i) => {
                const who = c.r.creators[0]
                return (
                  <div key={c.r.code} onClick={() => setDetail(c.r)} className="cursor-pointer bg-surface-2 border border-hairline rounded-apple-lg p-5 shadow-apple-sm hover:shadow-apple hover:border-accent/40 transition-shadow">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {sort === 'umsatz' && c.best > 0 && <span className="text-[11px] font-bold text-accent bg-accent-soft rounded-full px-2 py-0.5">#{i + 1}</span>}
                          <div className="text-ink-1 font-semibold text-sm truncate">{who ? who.name : 'Ohne Creator'}{c.r.creators.length > 1 ? ` +${c.r.creators.length - 1}` : ''}</div>
                        </div>
                        <div className="text-ink-3 text-xs mt-0.5 truncate">{who?.handle || '—'}</div>
                      </div>
                      {stateBadge(c.state)}
                    </div>

                    <button onClick={e => { e.stopPropagation(); copy(c.r.code) }} className="mt-3 inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-accent bg-accent-soft rounded-[9px] px-2.5 py-1">
                      {c.r.code}
                      <span className="text-[10px] font-sans font-medium opacity-70">{copied === c.r.code ? 'kopiert' : 'kopieren'}</span>
                    </button>

                    <div className="mt-4 flex items-end justify-between gap-4">
                      <div>
                        <div className="text-ink-1 text-3xl font-bold leading-none">{fmtEUR(c.umsatz)}</div>
                        <div className="text-ink-3 text-xs mt-1.5">Umsatz · {RANGES.find(r => r.id === range)!.label}</div>
                      </div>
                      <div className="w-28"><Spark orders={c.r.orders} /></div>
                    </div>

                    <div className="mt-4 pt-3.5 border-t border-hairline grid grid-cols-3 gap-2 text-xs">
                      <div><div className="text-ink-1 font-semibold text-sm">{c.best}</div><div className="text-ink-4">Bestellungen</div></div>
                      <div><div className="text-ink-1 font-semibold text-sm">{c.best ? fmtEUR2(c.aov) : '—'}</div><div className="text-ink-4">Ø Warenkorb</div></div>
                      <div><div className="text-ink-1 font-semibold text-sm">{ago(c.last)}</div><div className="text-ink-4">letzte Bestellung</div></div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
          <p className="text-ink-4 text-xs">Gezählt werden bezahlte, nicht stornierte Bestellungen mit dem Rabattcode (Shopify). Die Zahlen werden dauerhaft gespeichert und gehen nicht verloren, auch wenn Shopify nur die letzten 60 Tage ausliefert.</p>
        </div>
      </main>

      {/* Detail */}
      {detail && (() => {
        const c = computed.find(x => x.r.code === detail.code)!
        const all = detail.orders
        const total = all.reduce((s, o) => s + o.amount, 0)
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/30 flex justify-end" onClick={() => setDetail(null)}>
            <div className="w-full max-w-md bg-surface-0 h-full overflow-y-auto shadow-apple-lg border-l border-hairline" onClick={e => e.stopPropagation()}>
              <div className="px-6 py-5 border-b border-hairline flex items-start justify-between sticky top-0 bg-surface-0">
                <div>
                  <div className="text-ink-1 font-semibold">{detail.creators[0]?.name || 'Ohne Creator'} <span className="text-ink-3 font-normal text-sm">{detail.creators[0]?.handle}</span></div>
                  <div className="font-mono text-xs font-semibold text-accent mt-1">{detail.code}</div>
                </div>
                <button onClick={() => setDetail(null)} className="text-ink-3 hover:text-ink-1 text-xl leading-none px-2">×</button>
              </div>
              <div className="p-6 space-y-5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{fmtEUR(total)}</div><div className="text-ink-3 text-xs">Umsatz gesamt</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{all.length}</div><div className="text-ink-3 text-xs">Bestellungen gesamt</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{all.length ? fmtEUR2(total / all.length) : '—'}</div><div className="text-ink-3 text-xs">Ø Warenkorb</div></div>
                  <div className="bg-surface-2 border border-hairline rounded-apple p-4"><div className="text-ink-1 text-xl font-bold">{detail.klicks}</div><div className="text-ink-3 text-xs">Link-Klicks ({detail.links} Link{detail.links === 1 ? '' : 's'})</div></div>
                </div>
                <div className="text-ink-3 text-xs leading-relaxed bg-surface-2 border border-hairline rounded-apple p-3.5">
                  Shopify zählt für diesen Code {detail.shopifyUsage ?? '—'} Einlösungen insgesamt (inkl. Stornos und Mehrfachverwendungen). Davon sind {detail.cancelled} storniert und {all.length} gültige Bestellungen hier erfasst.
                </div>
                <div>
                  <div className="text-ink-1 text-sm font-semibold mb-2">Bestellungen</div>
                  {all.length === 0 ? <div className="text-ink-4 text-sm">Noch keine Bestellung.</div> : (
                    <div className="border border-hairline rounded-apple overflow-hidden">
                      {all.map(o => (
                        <div key={o.key} className="flex items-center justify-between px-4 py-2.5 text-sm border-b border-hairline-soft last:border-0">
                          <div><span className="text-ink-1 font-medium">{o.name}</span> <span className="text-ink-4 text-xs ml-1">{new Date(o.date).toLocaleDateString('de-DE')}</span></div>
                          <div className="text-ink-1 font-semibold">{fmtEUR2(o.amount)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {c && <div className="text-ink-4 text-xs">Im gewählten Zeitraum: {c.best} Bestellungen · {fmtEUR2(c.umsatz)}</div>}
              </div>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
