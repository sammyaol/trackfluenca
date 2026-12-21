'use client'
import { useEffect, useState } from 'react'
import { createBrowserClient } from '@supabase/ssr'
import Sidebar from '../components/Sidebar'

export default function Bestellungen() {
  const [bestellungen, setBestellungen] = useState<any[]>([])
  const [creators, setCreators] = useState<any[]>([])
  const [kampagnen, setKampagnen] = useState<any[]>([])
  const [loading, setLoading] = useState(true)
  const [showAdd, setShowAdd] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ creator_id: '', produkt: '', tracking_nummer: '', versandt_am: '', angekommen_am: '', notizen: '', status: 'Nicht versendet' })
  const [filter, setFilter] = useState('Alle')
  const [tracking, setTracking] = useState<Record<string, any>>({})
  const [trackingLoading, setTrackingLoading] = useState<string|null>(null)
  const [syncing, setSyncing] = useState(false)
  const [syncInfo, setSyncInfo] = useState('')
  const [pkCreator, setPkCreator] = useState('')
  const [pkQ, setPkQ] = useState('')
  const [pkRes, setPkRes] = useState<any[]>([])
  const [pkItems, setPkItems] = useState<{ sku: string; qty: number; title: string; variant: string; image?: string }[]>([])
  const [pkAddr, setPkAddr] = useState({ firstName: '', lastName: '', address1: '', address2: '', zip: '', city: '', countryCode: 'DE' })
  const [pkEmail, setPkEmail] = useState('')
  const [pkNote, setPkNote] = useState('')
  const [pkErr, setPkErr] = useState('')
  
  async function trackShipment(b: any) {
    if (!b.tracking_nummer) return
    setTrackingLoading(b.id)
    try {
      const res = await fetch('/api/tracking?number=' + encodeURIComponent(b.tracking_nummer))
      const data = await res.json()
      setTracking(prev => ({ ...prev, [b.id]: data }))
      // Status automatisch aktualisieren wenn API zugestellt sagt
      if (data.status && data.status !== b.status && !data.error) {
        await updateStatus(b.id, data.status)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setTrackingLoading(null)
    }
  }
  
  async function trackAll() {
    for (const b of bestellungen) {
      if (b.tracking_nummer && b.status !== 'Angekommen') {
        await trackShipment(b)
      }
    }
  }
  
  const sb = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)
  const getToken = async () => (await sb.auth.getSession()).data.session?.access_token

  useEffect(() => { load().then(() => syncPackstation(true)); const t = setInterval(() => syncPackstation(true), 5 * 60 * 1000); return () => clearInterval(t) }, [])

  // Artikelsuche in der Packstation (nur lesen)
  useEffect(() => {
    const q = pkQ.trim()
    if (!showAdd || q.length < 2) { setPkRes([]); return }
    const t = setTimeout(async () => {
      const token = await getToken()
      const r = await fetch('/api/packstation/search?q=' + encodeURIComponent(q), { headers: { authorization: 'Bearer ' + token } }).then(r => r.json()).catch(() => ({}))
      setPkRes(Array.isArray(r.items) ? r.items : [])
    }, 300)
    return () => clearTimeout(t)
  }, [pkQ, showAdd])

  // Status + Sendungsnummer aus der Packstation holen (nur lesen), danach DHL-Status der Sendungen
  async function syncPackstation(silent = false) {
    if (syncing) return
    setSyncing(true)
    try {
      const token = await getToken()
      if (!token) return
      const r = await fetch('/api/packstation/sync', { method: 'POST', headers: { authorization: 'Bearer ' + token } }).then(r => r.json())
      if (r.error) { if (!silent) setSyncInfo('Packstation: ' + r.error) }
      else {
        setSyncInfo(r.checked ? `Packstation abgefragt (${r.checked} Pakete)` : 'Keine übertragenen Pakete')
        if (r.updated) await load()
      }
    } catch (e: any) { if (!silent) setSyncInfo('Packstation nicht erreichbar') }
    finally { setSyncing(false) }
  }

  async function savePaket() {
    if (saving) return
    setPkErr('')
    if (!pkCreator) return setPkErr('Bitte einen Creator wählen.')
    if (!pkItems.length) return setPkErr('Bitte mindestens einen Artikel wählen.')
    setSaving(true)
    const token = await getToken()
    const res = await fetch('/api/bestellungen/paket', { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ creator_id: pkCreator, items: pkItems, address: pkAddr, email: pkEmail, note: pkNote }) })
    const j = await res.json().catch(() => ({}))
    setSaving(false)
    if (!res.ok) return setPkErr(j.error || 'Konnte nicht angelegt werden')
    setShowAdd(false); setPkCreator(''); setPkQ(''); setPkRes([]); setPkItems([]); setPkEmail(''); setPkNote('')
    setPkAddr({ firstName: '', lastName: '', address1: '', address2: '', zip: '', city: '', countryCode: 'DE' })
    setSyncInfo(`Paket ${j.packstation_name || ''} in die Packstation übertragen`)
    load()
  }
  
  async function load() {
    setLoading(true)
    const token = await getToken()
    if (!token) return
    const [b, c, k] = await Promise.all([
      fetch('/api/bestellungen', { headers: { authorization: 'Bearer ' + token } }).then(r => r.json()),
      fetch('/api/creators', { headers: { authorization: 'Bearer ' + token } }).then(r => r.json()),
      fetch('/api/kampagnen', { headers: { authorization: 'Bearer ' + token } }).then(r => r.json())
    ])
    setKampagnen(Array.isArray(k) ? k : [])
    const bestellungenArr = Array.isArray(b) ? b : []
    const creatorsArr = Array.isArray(c) ? c : []
    setCreators(creatorsArr)
    // Für jeden Creator ohne Bestellung: Platzhalter mit Status aus Creator (oder Nicht versendet)
    const merged = creatorsArr.map((cr:any) => {
      const existing = bestellungenArr.find((b:any) => b.creator_id === cr.id)
      if (existing) return existing
      return {
        id: 'virtual-' + cr.id,
        creator_id: cr.id,
        produkt: '',
        tracking_nummer: '',
        versandt_am: null,
        angekommen_am: null,
        status: cr.versand || 'Nicht versendet',
        virtual: true
      }
    })
    // + echte Bestellungen die zu gelöschten Creatorn gehören
    const orphans = bestellungenArr.filter((b:any) => !creatorsArr.find((c:any) => c.id === b.creator_id))
    setBestellungen([...merged, ...orphans])
    setLoading(false)
  }
  
  async function ensureBestellung(virtualId: string, creatorId: string) {
    // Erstelle echte Bestellung aus virtuellem Eintrag
    const token = await getToken()
    const res = await fetch('/api/bestellungen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token },
      body: JSON.stringify({ creator_id: creatorId, status: 'Nicht versendet' })
    })
    const newB = await res.json()
    setBestellungen(prev => prev.map(b => b.id === virtualId ? newB : b))
    return newB
  }

  async function save() {
    if (saving) return
    setSaving(true)
    const token = await getToken()
    await fetch('/api/bestellungen', { method: 'POST', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(form) })
    setShowAdd(false)
    setForm({ creator_id: '', produkt: '', tracking_nummer: '', versandt_am: '', angekommen_am: '', notizen: '', status: 'Nicht versendet' })
    setSaving(false)
    load()
  }

  async function updateStatus(id: string, status: string) {
    const token = await getToken()
    const b = bestellungen.find(b => b.id === id)
    if (!b) return
    const extra: any = { status }
    if (status === 'Versendet' && !b.versandt_am) extra.versandt_am = new Date().toISOString().split('T')[0]
    if (status === 'Angekommen' && !b.angekommen_am) extra.angekommen_am = new Date().toISOString().split('T')[0]
    if (b.virtual) {
      const newB = await ensureBestellung(id, b.creator_id)
      await fetch('/api/bestellungen/' + newB.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(extra) })
      setBestellungen(prev => prev.map(x => x.id === newB.id ? {...x, ...extra} : x))
    } else {
      await fetch('/api/bestellungen/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify(extra) })
      setBestellungen(prev => prev.map(x => x.id === id ? {...x, ...extra} : x))
    }
  }
  
  async function updateField(id: string, field: string, value: string) {
    const b = bestellungen.find(b => b.id === id)
    if (!b) return
    const token = await getToken()
    if (b.virtual) {
      const newB = await ensureBestellung(id, b.creator_id)
      await fetch('/api/bestellungen/' + newB.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ [field]: value }) })
      setBestellungen(prev => prev.map(x => x.id === newB.id ? {...x, [field]: value} : x))
    } else {
      await fetch('/api/bestellungen/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ [field]: value }) })
      setBestellungen(prev => prev.map(x => x.id === id ? {...x, [field]: value} : x))
    }
  }

  async function deleteB(id: string) {
    const token = await getToken()
    await fetch('/api/bestellungen/' + id, { method: 'DELETE', headers: { authorization: 'Bearer ' + token } })
    setBestellungen(prev => prev.filter(b => b.id !== id))
  }

  const filtered = filter === 'Alle' ? bestellungen : bestellungen.filter(b => b.status === filter)
  const stats = {
    total: bestellungen.length,
    nichtVersendet: bestellungen.filter(b => (b.status || 'Nicht versendet') === 'Nicht versendet').length,
    versendet: bestellungen.filter(b => b.status === 'Versendet').length,
    angekommen: bestellungen.filter(b => b.status === 'Angekommen').length,
  }

  const kampagneVon = (b: any) => {
    const c = creators.find(c => c.id === b.creator_id)
    const k = (c?.kampagne || '').trim()
    return k || 'Nicht zugeordnet'
  }
  const gruppen: { name: string; items: any[] }[] = (() => {
    const map: Record<string, any[]> = {}
    for (const b of filtered) {
      const k = kampagneVon(b)
      if (!map[k]) map[k] = []
      map[k].push(b)
    }
    const namen = Object.keys(map).sort((a, b) => {
      if (a === 'Nicht zugeordnet') return 1
      if (b === 'Nicht zugeordnet') return -1
      return a.localeCompare(b)
    })
    return namen.map(name => ({ name, items: map[name] }))
  })()

  const farben = ['from-violet-600 to-purple-800','from-blue-600 to-cyan-800','from-amber-600 to-orange-800','from-emerald-600 to-teal-800','from-rose-600 to-pink-800']
  const farbeVon = (name: string) => {
    const idx = kampagnen.findIndex((k: any) => (k.name || '').trim() === name.trim())
    return idx >= 0 ? farben[idx % farben.length] : 'from-gray-600 to-gray-800'
  }

  return (
    <div className="app-shell flex min-h-screen bg-surface-0">
      <Sidebar />
      <main className="flex-1 md:ml-60 p-6 pb-20">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-ink-1">Bestellungen</h1>
            {syncInfo && <p className="text-ink-4 text-xs mt-1">{syncInfo}</p>}
            <p className="text-ink-3 text-sm mt-1">{stats.total} Creator · {stats.nichtVersendet} offen · {stats.versendet} unterwegs · {stats.angekommen} zugestellt</p>
          </div>
          <div className="flex gap-2">
            <button onClick={() => syncPackstation(false).then(() => trackAll())} disabled={syncing} className="px-3 py-1.5 rounded-apple-sm border border-hairline text-ink-1 text-xs hover:bg-white/[0.04] transition-colors font-medium flex items-center gap-2">
              <span>{syncing ? '…' : '⇄'}</span> Packstation abfragen
            </button>
            <button onClick={trackAll} className="px-3 py-1.5 rounded-apple-sm border border-hairline text-ink-1 text-xs hover:bg-white/[0.04] transition-colors font-medium flex items-center gap-2">
              <span>↻</span> Tracking aktualisieren
            </button>
            <button onClick={() => setShowAdd(true)} className="px-3 py-1.5 rounded-apple-sm bg-accent text-ink-1 text-xs hover:bg-accent-hover shadow-[0_6px_20px_-4px_rgba(10,132,255,0.55)] transition-colors font-medium">+ Neues Paket</button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          {([['Alle', stats.total, 'text-ink-1'], ['Nicht versendet', stats.nichtVersendet, 'text-ink-2'], ['Versendet', stats.versendet, 'text-amber-400'], ['Angekommen', stats.angekommen, 'text-emerald-400']] as [string,number,string][]).map(([label, n, color]) => (
            <button key={label} onClick={() => setFilter(label)} className={`bg-surface-0 rounded-apple-sm border p-4 text-left transition-colors ${filter === label ? 'border-accent' : 'border-hairline-soft hover:border-white/[0.12]'}`}>
              <div className="text-ink-3 text-xs mb-1">{label}</div>
              <div className={`text-2xl font-bold ${color}`}>{n}</div>
            </button>
          ))}
        </div>

        {loading ? (
          <div className="bg-surface-0 rounded-apple-lg border border-hairline-soft flex items-center justify-center py-20 gap-3"><span className="w-4 h-4 border-2 border-white/20 border-t-white/60 rounded-full animate-spin"/><span className="text-ink-3 text-sm">Lädt...</span></div>
        ) : gruppen.length === 0 ? (
          <div className="bg-surface-0 rounded-apple-lg border border-hairline-soft text-center py-20 text-ink-4 text-sm">Keine Bestellungen</div>
        ) : (
          <div className="space-y-6">
            {gruppen.map(gruppe => {
              const versendetN = gruppe.items.filter(b => b.status === 'Versendet' || b.status === 'Angekommen').length
              const gesamtN = gruppe.items.length
              const alleRaus = versendetN === gesamtN && gesamtN > 0
              return (
                <div key={gruppe.name} className="bg-surface-0 rounded-apple-lg border border-hairline-soft overflow-hidden">
                  <div className="flex items-center justify-between px-5 py-3 border-b border-hairline-soft bg-white/[0.02]">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-semibold ${gruppe.name === 'Nicht zugeordnet' ? 'text-ink-3' : 'text-ink-1'}`}>{gruppe.name}</span>
                      <span className="text-ink-4 text-xs">· {gesamtN} Creator</span>
                    </div>
                    <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${alleRaus ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                      {versendetN} / {gesamtN} versendet
                    </span>
                  </div>
                  <table className="w-full table-fixed">
                    <colgroup>
                      <col className="w-[22%]" /><col className="w-[14%]" /><col className="w-[18%]" /><col className="w-[12%]" /><col className="w-[12%]" /><col className="w-[14%]" /><col className="w-[8%]" />
                    </colgroup>
                    <thead><tr className="text-left text-ink-3 text-xs border-b border-hairline-soft">
                      <th className="px-5 py-2.5 font-medium">Creator</th>
                      <th className="px-5 py-2.5 font-medium">Produkt</th>
                      <th className="px-5 py-2.5 font-medium">Tracking</th>
                      <th className="px-5 py-2.5 font-medium">Versandt</th>
                      <th className="px-5 py-2.5 font-medium">Angekommen</th>
                      <th className="px-5 py-2.5 font-medium">Status</th>
                      <th className="px-5 py-2.5 font-medium">Aktion</th>
                    </tr></thead>
                    <tbody>
                      {gruppe.items.map(b => {
                  const creator = creators.find(c => c.id === b.creator_id)
                  return (
                    <tr key={b.id} className="border-b border-hairline-soft hover:bg-white/[0.02]">
                      <td className="px-5 py-3">
                        <div className="text-ink-1 text-sm font-medium">{creator?.name || '—'}</div>
                        <div className="text-ink-4 text-xs">{creator?.ig || ''}</div>
                      </td>
                      <td className="px-5 py-3">
                        <input defaultValue={b.produkt || ''} placeholder="—" onBlur={e => e.target.value !== (b.produkt||'') && updateField(b.id, 'produkt', e.target.value)} className="bg-transparent text-ink-1 text-sm w-full focus:outline-none focus:bg-white/[0.04] rounded px-1"/>
                        {b.packstation_name && <div className="text-[10px] text-ink-4 px-1 mt-0.5">Packstation {b.packstation_name} · {({offen:'wartet aufs Packen',in_arbeit:'wird gepackt',problem:'Problem',versendet:'versendet',manuell:'manuell',entfallen:'entfallen'} as any)[b.packstation_status] || b.packstation_status}</div>}
                      </td>
                      <td className="px-5 py-3">
                        <input defaultValue={b.tracking_nummer || ''} placeholder="—" onBlur={e => e.target.value !== (b.tracking_nummer||'') && updateField(b.id, 'tracking_nummer', e.target.value)} className="bg-transparent text-ink-2 text-xs font-mono w-full focus:outline-none focus:bg-white/[0.04] rounded px-1"/>
                      </td>
                      <td className="px-5 py-3 text-ink-3 text-xs">{b.versandt_am || '—'}</td>
                      <td className="px-5 py-3 text-ink-3 text-xs">{b.angekommen_am || '—'}</td>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <select value={b.status} onChange={e => updateStatus(b.id, e.target.value)}
                            className={`text-xs px-2 py-1 rounded-full border cursor-pointer focus:outline-none ${b.status === 'Angekommen' ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' : b.status === 'Versendet' ? 'bg-amber-500/15 text-amber-400 border-amber-500/30' : 'bg-ink-3/15 text-ink-2 border-hairline/30'}`}>
                            <option value="Nicht versendet">Nicht versendet</option>
                            <option value="Versendet">Versendet</option>
                            <option value="Angekommen">Angekommen</option>
                          </select>
                          {b.tracking_nummer && (
                            <button onClick={() => trackShipment(b)} disabled={trackingLoading === b.id} className="text-ink-3 hover:text-ink-1 text-xs transition-colors" title="DHL-Status abrufen">
                              {trackingLoading === b.id ? <span className="w-3 h-3 border-2 border-white/20 border-t-white rounded-full animate-spin inline-block"/> : '↻'}
                            </button>
                          )}
                        </div>
                        {tracking[b.id] && !tracking[b.id].error && (
                          <div className="text-[10px] text-ink-3 mt-1">{tracking[b.id].description}</div>
                        )}
                        {tracking[b.id]?.error && (
                          <div className="text-[10px] text-red-400/70 mt-1">DHL: {tracking[b.id].error}</div>
                        )}
                      </td>
                      <td className="px-5 py-3">
                        {!b.virtual && <button onClick={() => deleteB(b.id)} className="text-red-500/50 hover:text-red-400 text-xs px-2 py-1 rounded hover:bg-red-950/30 transition-colors">Löschen</button>}
                      </td>
                    </tr>
                  )
                      })}
                    </tbody>
                  </table>
                </div>
              )
            })}
          </div>
        )}

        {showAdd && (
          <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 backdrop-blur-sm overflow-y-auto py-8" onClick={() => setShowAdd(false)}>
            <div onClick={e => e.stopPropagation()} className="bg-surface-0 border border-hairline rounded-apple-lg p-6 w-full max-w-xl space-y-3">
              <h2 className="text-ink-1 font-semibold">Neues Paket für einen Creator</h2>
              <p className="text-ink-4 text-xs">Wird als manuelles Paket (Grund „Influencer“) in die Packstation übertragen. Nur innerhalb der EU, der Empfänger bekommt keine Versandmail.</p>
              <div>
                <label className="text-ink-4 text-xs block mb-1">Creator</label>
                <select value={pkCreator} onChange={e => {
                  setPkCreator(e.target.value)
                  const c = creators.find(c => c.id === e.target.value)
                  if (c && !pkAddr.firstName && !pkAddr.address1 && c.name) { const parts = String(c.name).trim().split(/\s+/); setPkAddr(a => ({ ...a, firstName: parts[0] || '', lastName: parts.slice(1).join(' ') })) }
                }} className="w-full bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm">
                  <option value="">— wählen —</option>
                  {creators.map(c => <option key={c.id} value={c.id}>{c.name}{(c.ig || c.tt) ? ' · ' + (String(c.ig || c.tt).startsWith('@') ? (c.ig || c.tt) : '@' + (c.ig || c.tt)) : ''}</option>)}
                </select>
              </div>
              <div>
                <label className="text-ink-4 text-xs block mb-1">Artikel suchen</label>
                <input value={pkQ} onChange={e => setPkQ(e.target.value)} placeholder="z. B. Tennis Bracelet gold" className="w-full bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                {pkRes.length > 0 && (
                  <div className="mt-2 max-h-52 overflow-y-auto border border-hairline-soft rounded-apple-sm divide-y divide-hairline-soft">
                    {pkRes.map(p => (
                      <button key={p.sku} type="button" onClick={() => { setPkItems(it => it.some(x => x.sku === p.sku) ? it.map(x => x.sku === p.sku ? { ...x, qty: x.qty + 1 } : x) : [...it, { sku: p.sku, qty: 1, title: p.title, variant: p.variant || '', image: p.image }]); setPkQ(''); setPkRes([]) }} className="w-full flex items-center gap-3 px-2 py-1.5 text-left hover:bg-white/[0.04]">
                        {p.image ? <img src={p.image} alt="" className="w-9 h-9 rounded object-cover"/> : <span className="w-9 h-9 rounded bg-white/[0.06]"/>}
                        <span className="flex-1 min-w-0"><span className="block text-ink-1 text-sm truncate">{p.title}</span><span className="block text-ink-4 text-[11px] truncate">{p.variant || p.sku} · Bestand {p.stock ?? 0}</span></span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {pkItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-ink-4 text-xs">Im Paket</div>
                  {pkItems.map(x => (
                    <div key={x.sku} className="flex items-center gap-3 border border-hairline-soft rounded-apple-sm px-2 py-1.5">
                      {x.image ? <img src={x.image} alt="" className="w-9 h-9 rounded object-cover"/> : <span className="w-9 h-9 rounded bg-white/[0.06]"/>}
                      <span className="flex-1 min-w-0"><span className="block text-ink-1 text-sm truncate">{x.title}</span><span className="block text-ink-4 text-[11px] truncate">{x.variant || x.sku}</span></span>
                      <input type="number" min={1} max={100} value={x.qty} onChange={e => setPkItems(it => it.map(y => y.sku === x.sku ? { ...y, qty: Math.max(1, parseInt(e.target.value, 10) || 1) } : y))} className="w-14 bg-surface-0 border border-hairline rounded-apple-sm px-2 py-1 text-ink-1 text-sm"/>
                      <button type="button" onClick={() => setPkItems(it => it.filter(y => y.sku !== x.sku))} className="text-ink-4 hover:text-red-400 px-1">×</button>
                    </div>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <input value={pkAddr.firstName} onChange={e => setPkAddr({ ...pkAddr, firstName: e.target.value })} placeholder="Vorname" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.lastName} onChange={e => setPkAddr({ ...pkAddr, lastName: e.target.value })} placeholder="Nachname" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.address1} onChange={e => setPkAddr({ ...pkAddr, address1: e.target.value })} placeholder="Straße und Hausnr." className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.address2} onChange={e => setPkAddr({ ...pkAddr, address2: e.target.value })} placeholder="Adresszusatz (optional)" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.zip} onChange={e => setPkAddr({ ...pkAddr, zip: e.target.value })} placeholder="PLZ" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.city} onChange={e => setPkAddr({ ...pkAddr, city: e.target.value })} placeholder="Ort" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input value={pkAddr.countryCode} maxLength={2} onChange={e => setPkAddr({ ...pkAddr, countryCode: e.target.value.toUpperCase() })} placeholder="Land (DE, AT …)" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
                <input type="email" value={pkEmail} onChange={e => setPkEmail(e.target.value)} placeholder="E-Mail (optional)" className="bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm"/>
              </div>
              <textarea value={pkNote} onChange={e => setPkNote(e.target.value)} rows={2} placeholder="Pack-Hinweis, z. B. Karte beilegen" className="w-full bg-surface-0 border border-hairline rounded-apple-sm px-2 py-2 text-ink-1 text-sm resize-none"/>
              {pkErr && <div className="text-red-400 text-xs">{pkErr}</div>}
              <div className="flex gap-2 pt-1">
                <button onClick={savePaket} disabled={saving} className={`flex-1 py-2.5 rounded-apple-sm text-sm font-medium flex items-center justify-center gap-2 ${!saving ? 'bg-accent text-ink-1 hover:bg-accent-hover' : 'bg-white/[0.05] text-ink-4 cursor-not-allowed'}`}>
                  {saving && <span className="w-3 h-3 border-2 border-white/30 border-t-white rounded-full animate-spin"/>}
                  {saving ? 'Überträgt…' : 'Paket anlegen'}
                </button>
                <button onClick={() => setShowAdd(false)} className="px-4 py-2.5 rounded-apple-sm border border-hairline text-ink-2 text-sm">Abbrechen</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
