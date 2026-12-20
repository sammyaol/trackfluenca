import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!)
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

async function authUser(req: NextRequest) {
  const token = req.headers.get('authorization')?.replace('Bearer ', '')
  if (!token) return { user: null, token: '' }
  const { data: { user } } = await supabase.auth.getUser(token)
  return { user, token }
}

const norm = (h?: string | null) => (h || '').trim().replace(/^@\s*/, '').toLowerCase()

// Holt Aufrufe/Likes/Cover ueber die bestehende Post-Abfrage (RapidAPI)
async function fetchStats(req: NextRequest, token: string, link: string) {
  const r = await fetch(`${req.nextUrl.origin}/api/post-stats?link=${encodeURIComponent(link)}`, { headers: { authorization: 'Bearer ' + token }, cache: 'no-store' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'Abfrage fehlgeschlagen')
  return j
}

async function resolveUrl(link: string): Promise<string> {
  if (!/(vm\.|vt\.)tiktok\.com\/|tiktok\.com\/t\//i.test(link)) return link
  try { return (await fetch(link, { redirect: 'follow', headers: { 'User-Agent': UA } })).url || link } catch { return link }
}
// Ohne Zahlen: Titelbild, Handle und Text ueber TikToks oeffentliche oEmbed-Schnittstelle
async function oembed(link: string): Promise<{ cover: string; author: string; caption: string }> {
  try {
    const r = await fetch('https://www.tiktok.com/oembed?url=' + encodeURIComponent(link))
    const j: any = await r.json()
    const author = String(j.author_unique_id || '') || (String(j.author_url || '').match(/@([^/?#]+)/)?.[1] || '')
    return { cover: j.thumbnail_url || '', author, caption: j.title || '' }
  } catch { return { cover: '', author: '', caption: '' } }
}

// Cover dauerhaft speichern (CDN-Links laufen nach einigen Tagen ab)
async function storeCover(id: string, url: string): Promise<string | null> {
  if (!url) return null
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' } })
    if (!res.ok) return null
    const buf = Buffer.from(await res.arrayBuffer())
    const path = `video-covers/${id}.jpg`
    const { error } = await supabase.storage.from('avatars').upload(path, buf, { contentType: res.headers.get('content-type') || 'image/jpeg', upsert: true })
    if (error) return null
    return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now()
  } catch { return null }
}

export async function GET(req: NextRequest) {
  const { user } = await authUser(req)
  if (!user) return NextResponse.json([], { status: 200 })
  const { data } = await supabase.from('creator_videos').select('*').eq('user_id', user.id).order('likes', { ascending: false })
  return NextResponse.json(data || [])
}

// Neues Video: { url, creator_id? } -> Zahlen holen, Cover speichern, dem Creator zuordnen
export async function POST(req: NextRequest) {
  const { user, token } = await authUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await req.json().catch(() => ({}))
  const url = String(body.url || '').trim()
  if (!url) return NextResponse.json({ error: 'Link fehlt' }, { status: 400 })

  const { data: dup } = await supabase.from('creator_videos').select('id').eq('user_id', user.id).eq('url', url).maybeSingle()
  if (dup) return NextResponse.json({ error: 'Dieses Video ist schon eingetragen.' }, { status: 409 })

  let st: any
  const m = body.manual
  if (m && Number.isFinite(Number(m.views)) && Number.isFinite(Number(m.likes))) {
    // Manuelle Eingabe (z. B. wenn TikTok die automatische Abfrage sperrt)
    const full = await resolveUrl(url)
    const o = await oembed(full)
    st = { platform: /instagram\.com/i.test(full) ? 'instagram' : 'tiktok', author: o.author || full.match(/@([^/?#]+)/)?.[1] || '', caption: o.caption, cover: o.cover,
      views: Number(m.views), likes: Number(m.likes), comments: Number(m.comments) || 0, shares: Number(m.shares) || 0, post_datum: m.post_datum || null }
  } else {
    try { st = await fetchStats(req, token, url) } catch (e: any) { return NextResponse.json({ error: e.message, manual_possible: true }, { status: 502 }) }
  }

  let creatorId: string | null = body.creator_id || null
  if (!creatorId && st.author) {
    const a = norm(st.author)
    const { data: cs } = await supabase.from('creators').select('id, ig, tt').eq('user_id', user.id)
    const hit = (cs || []).find((c: any) => norm(c.ig) === a || norm(c.tt) === a)
    if (hit) creatorId = hit.id
  }
  if (!creatorId) return NextResponse.json({ error: `Creator nicht erkannt${st.author ? ' (@' + st.author + ')' : ''}. Bitte oben den Creator auswählen.`, author: st.author || null, manual_possible: true }, { status: 422 })

  const { data: row, error } = await supabase.from('creator_videos').insert([{
    user_id: user.id, creator_id: creatorId, url, platform: st.platform, author: st.author || null, caption: st.caption || null,
    views: st.views || 0, likes: st.likes || 0, comments: st.comments || 0, shares: st.shares || 0,
    post_datum: st.post_datum || null, code_genannt: false,
  }]).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const cover = await storeCover(row.id, st.cover)
  if (cover) { await supabase.from('creator_videos').update({ cover_url: cover }).eq('id', row.id); row.cover_url = cover }
  return NextResponse.json(row)
}

// Zahlen neu laden ({ id, refresh: true }) oder Schalter aendern ({ id, code_genannt })
export async function PATCH(req: NextRequest) {
  const { user, token } = await authUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const b = await req.json().catch(() => ({}))
  const { data: v } = await supabase.from('creator_videos').select('*').eq('id', b.id).eq('user_id', user.id).maybeSingle()
  if (!v) return NextResponse.json({ error: 'nicht gefunden' }, { status: 404 })
  const patch: any = {}
  if (typeof b.code_genannt === 'boolean') patch.code_genannt = b.code_genannt
  if (b.creator_id) patch.creator_id = b.creator_id
  if (typeof b.cover_data === 'string' && b.cover_data.startsWith('data:image/')) {
    // Selbst hochgeladenes Titelbild (vom Browser schon verkleinert)
    const buf = Buffer.from(b.cover_data.split(',')[1] || '', 'base64')
    if (buf.length > 0 && buf.length < 1_500_000) {
      const path = `video-covers/${v.id}.jpg`
      const { error: upErr } = await supabase.storage.from('avatars').upload(path, buf, { contentType: 'image/jpeg', upsert: true })
      if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 })
      patch.cover_url = supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl + '?v=' + Date.now()
    }
  }
  if (b.refresh) {
    try {
      const st = await fetchStats(req, token, v.url)
      Object.assign(patch, { views: st.views || 0, likes: st.likes || 0, comments: st.comments || 0, shares: st.shares || 0, fetched_at: new Date().toISOString() })
      if (!v.cover_url) { const c = await storeCover(v.id, st.cover); if (c) patch.cover_url = c }
    } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }) }
  }
  const { data, error } = await supabase.from('creator_videos').update(patch).eq('id', v.id).select().single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}

export async function DELETE(req: NextRequest) {
  const { user } = await authUser(req)
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = req.nextUrl.searchParams.get('id')
  await supabase.from('creator_videos').delete().eq('id', id!).eq('user_id', user.id)
  return NextResponse.json({ ok: true })
}
