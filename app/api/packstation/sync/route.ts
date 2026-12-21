import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { packstation } from '@/lib/packstation'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

// Liest Status + Sendungsnummer der übertragenen Pakete aus der Packstation (nur lesen) und trägt sie bei den Bestellungen ein.
export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  const { data: { user } } = token ? await supabase.auth.getUser(token) : { data: { user: null } }
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const { data: rows } = await supabase.from('bestellungen').select('id,packstation_id,status,tracking_nummer,versandt_am').eq('user_id', user.id).not('packstation_id', 'is', null).neq('status', 'Angekommen')
  const list = rows || []
  if (!list.length) return NextResponse.json({ updated: 0, checked: 0 })
  let res: { orders: any[] }
  try { res = await packstation({ action: 'status', ids: list.map(r => r.packstation_id) }) }
  catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }) }
  const by = new Map(res.orders.map(o => [o.id, o]))
  let updated = 0
  for (const r of list) {
    const o = by.get(r.packstation_id)
    if (!o) continue
    const tr = String(o.tracking || '').split(/[,\s]+/).filter(Boolean)[0] || null
    const patch: Record<string, any> = { packstation_status: o.status, packstation_synced_at: new Date().toISOString() }
    if (tr && tr !== r.tracking_nummer) patch.tracking_nummer = tr
    if (o.status === 'versendet') {
      patch.status = 'Versendet'
      if (!r.versandt_am) patch.versandt_am = String(o.packed_at || new Date().toISOString()).slice(0, 10)
    }
    const { error } = await supabase.from('bestellungen').update(patch).eq('id', r.id)
    if (!error) updated++
  }
  return NextResponse.json({ updated, checked: list.length })
}
