'use client'
import Link from 'next/link'

// Umschalter zwischen Rabattcodes und Tracking-Links (zwei getrennte Seiten)
export default function TrackingSwitch({ active }: { active: 'codes' | 'links' }) {
  const base = 'px-3.5 py-1.5 rounded-[9px] text-xs font-medium'
  const on = 'bg-surface-0 text-ink-1 shadow-apple-sm'
  const off = 'text-ink-3 hover:text-ink-1'
  return (
    <div className="flex bg-surface-3 rounded-apple-sm p-1">
      <Link href="/tracking" className={`${base} ${active === 'codes' ? on : off}`}>Rabattcodes</Link>
      <Link href="/tracking-links" className={`${base} ${active === 'links' ? on : off}`}>Tracking-Links</Link>
    </div>
  )
}
