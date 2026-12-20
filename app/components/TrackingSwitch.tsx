'use client'
import Link from 'next/link'

type Tab = 'codes' | 'links' | 'organisch'

// Umschalter zwischen den Tracking-Ansichten (jeweils eigene Seite)
export default function TrackingSwitch({ active }: { active: Tab }) {
  const base = 'px-3.5 py-1.5 rounded-[9px] text-xs font-medium'
  const on = 'bg-surface-0 text-ink-1 shadow-apple-sm'
  const off = 'text-ink-3 hover:text-ink-1'
  const tabs: { id: Tab; href: string; label: string }[] = [
    { id: 'codes', href: '/tracking', label: 'Rabattcodes' },
    { id: 'links', href: '/tracking-links', label: 'Tracking-Links' },
    { id: 'organisch', href: '/tracking-organisch', label: 'Ohne Code' },
  ]
  return (
    <div className="flex bg-surface-3 rounded-apple-sm p-1">
      {tabs.map(t => <Link key={t.id} href={t.href} className={`${base} ${active === t.id ? on : off}`}>{t.label}</Link>)}
    </div>
  )
}
