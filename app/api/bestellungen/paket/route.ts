import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { packstation } from '@/lib/packstation'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)

// Neues Paket für einen Influencer: erst bei Trackfluencer speichern (verknüpft), dann als manuelles Paket in die Packstation schieben.
export async function POST(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  const { data: { user } } = token ? await supabase.auth.getUser(token) : { data: { user: null } }
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json()
  const items: { sku: string; qty: number; title?: string; variant?: string }[] = Array.isArray(b.items) ? b.items : []
  if (!b.creator_id) return NextResponse.json({ error: 'Bitte einen Creator wählen.' }, { status: 400 })
  if (!items.length) return NextResponse.json({ error: 'Bitte mindestens einen Artikel wählen.' }, { status: 400 })
  const a = b.address || {}
  const produkt = items.map(i => `${i.qty}× ${i.title || i.sku}${i.variant ? ' ' + i.variant : ''}`).join(', ')
  const { data: row, error } = await supabase.from('bestellungen').insert({
    user_id: user.id, creator_id: b.creator_id, produkt, status: 'Nicht versendet', notizen: b.note || null,
    empfaenger: { ...a, email: b.email || '' }, artikel: items,
  }).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  try {
    const r = await packstation<{ id: string; name: string }>({
      action: 'create', ext: row.id, items: items.map(i => ({ sku: i.sku, qty: i.qty })), address: a, email: b.email || '', note: b.note || '',
    })
    const { data: upd } = await supabase.from('bestellungen').update({ packstation_id: r.id, packstation_name: r.name, packstation_status: 'offen', packstation_synced_at: new Date().toISOString() }).eq('id', row.id).select().single()
    return NextResponse.json(upd || row)
  } catch (e: any) {
    await supabase.from('bestellungen').delete().eq('id', row.id) // nichts halb angelegt zurücklassen
    return NextResponse.json({ error: e.message }, { status: 422 })
  }
}
