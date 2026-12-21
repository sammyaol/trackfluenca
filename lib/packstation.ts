// Brücke zur Packstation (eigene Edge Function "influencer" im Packstation-Projekt).
// Kann nur: Artikel suchen (lesen), manuelles Paket "Influencer" anlegen, Status lesen.
const URL_ = process.env.PACKSTATION_FN_URL || 'https://zrznvgzauhbqubjjmdno.supabase.co/functions/v1/influencer'

export async function packstation<T = any>(body: Record<string, unknown>): Promise<T> {
  const key = process.env.PACKSTATION_BRIDGE_KEY
  if (!key) throw new Error('PACKSTATION_BRIDGE_KEY fehlt')
  const r = await fetch(URL_, { method: 'POST', headers: { 'content-type': 'application/json', 'x-bridge-key': key }, body: JSON.stringify(body), cache: 'no-store' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j?.ok === false) throw new Error(j?.msg || `Packstation antwortet mit ${r.status}`)
  return j as T
}
