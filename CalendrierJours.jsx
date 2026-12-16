import { useState } from 'react'
import { ChevronLeft, ChevronRight, Calendar } from 'lucide-react'

// Petit calendrier : seuls les jours disponibles (avec relevé, ou aujourd'hui / demain) sont cliquables, les autres sont grisés
export default function CalendrierJours({ value, dispo, calcules = [], onChange }) {
  const [ouvert, setOuvert] = useState(false)
  const [mois, setMois] = useState(() => (value || new Date().toISOString().slice(0, 10)).slice(0, 7))
  const ok = new Set(dispo)
  const vert = new Set(calcules)
  const [an, mm] = mois.split('-').map(Number)
  const premier = new Date(Date.UTC(an, mm - 1, 1))
  const decal = (premier.getUTCDay() + 6) % 7 // lundi = 0
  const nb = new Date(Date.UTC(an, mm, 0)).getUTCDate()
  const aller = n => { const d = new Date(Date.UTC(an, mm - 1 + n, 1)); setMois(d.toISOString().slice(0, 7)) }
  const cases = [...Array(decal).fill(null), ...Array.from({ length: nb }, (_, i) => `${mois}-${String(i + 1).padStart(2, '0')}`)]
  const lib = value ? new Date(value + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'Choisir un jour'
  return (
    <div style={{ position: 'relative' }}>
      <button type="button" onClick={() => { if (value) setMois(value.slice(0, 7)); setOuvert(o => !o) }} style={{ display: 'flex', alignItems: 'center', gap: 6, border: '1px solid var(--gray-200, #e5e7eb)', borderRadius: 8, padding: '6px 12px', fontSize: 13, fontWeight: 600, background: 'var(--white, #fff)', color: 'var(--gray-800, #1f2937)', cursor: 'pointer' }}>
        <Calendar size={14} /> {lib}
      </button>
      {ouvert && (
        <div style={{ position: 'absolute', right: 0, top: 38, zIndex: 20, width: 252, padding: 10, background: 'var(--white, #fff)', border: '1px solid var(--gray-200, #e5e7eb)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,.12)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => aller(-1)}><ChevronLeft size={14} /></button>
            <b style={{ fontSize: 13, textTransform: 'capitalize' }}>{premier.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</b>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => aller(1)}><ChevronRight size={14} /></button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2, textAlign: 'center', fontSize: 12 }}>
            {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((j, i) => <div key={i} style={{ color: 'var(--gray-400)', fontSize: 11 }}>{j}</div>)}
            <div style={{ gridColumn: '1 / -1', fontSize: 10, color: 'var(--gray-400)', textAlign: 'left', marginTop: 2 }}><span style={{ background: '#d1fae5', color: '#047857', borderRadius: 3, padding: '0 4px' }}>vert</span> déjà calculé · gris = indisponible</div>
            {cases.map((d, i) => !d ? <div key={i} /> : (
              <button key={d} type="button" disabled={!ok.has(d)} onClick={() => { onChange(d); setOuvert(false) }}
                style={{ border: 'none', borderRadius: 6, padding: '6px 0', cursor: ok.has(d) ? 'pointer' : 'not-allowed', fontWeight: d === value ? 700 : 500, background: d === value ? 'var(--accent, #2563eb)' : vert.has(d) ? '#d1fae5' : 'transparent', color: d === value ? '#fff' : vert.has(d) ? '#047857' : ok.has(d) ? 'var(--gray-800, #1f2937)' : 'var(--gray-300, #d1d5db)', textDecoration: ok.has(d) ? 'none' : 'line-through' }}>
                {Number(d.slice(8))}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
