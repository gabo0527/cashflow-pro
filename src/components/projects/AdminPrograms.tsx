import React from 'react'

// Admin presentation only. Never write these labels back to the shared project.
export const blackbirdId = 'b95a0a47-91e2-4074-84e1-c1fb9033c7af'
const programs = [
  ['Project North', /\b(?:Anthropic|BOLT)\b/i],
  ['Project Atmosphere', /\bCAN-1\b/i],
  ['Project Panthalessa', /\bPanthalessa\b/i],
  ['Nebius', /\bNebi(?:o)?us\b/i],
] as const

export function adminProject(clientId: string, name: string) {
  const match = clientId === blackbirdId && programs.find(([, pattern]) => pattern.test(name))
  const program = match ? match[0] : ''
  const raw = program && name.startsWith(program + ' / ') ? name.slice(program.length + 3) : name
  const vertical = program === 'Project North' ? raw.replace(/\bAnthropic\b/gi, 'BOLT') : raw
  return { program, vertical, label: program ? program + ' / ' + vertical : vertical }
}

type Choice = { id: string; label: string; clientId: string }
type Props = { choices: Choice[]; selected: string[]; onChange: (ids: string[]) => void; dropdown?: boolean }

export function ProgramPicker({choices, selected, onChange, dropdown}: Props) {
  const items = choices.map(p => {
    const { program, vertical } = adminProject(p.clientId, p.label)
    return { id: p.id, group: program || 'Other projects', title: vertical }
  })
  const picked = new Set(selected)
  const count = items.filter(item => picked.has(item.id)).length
  const controls = <div className="flex justify-between gap-3 text-xs text-blue-700">
    <button type="button" onClick={() => onChange(items.map(i => i.id))}>Select all projects</button>
    <button type="button" onClick={() => onChange([])}>Clear projects</button>
  </div>
  const groups = <div className={dropdown ? 'space-y-3 mt-3' : 'grid gap-2 mt-2 lg:grid-cols-2'}>
    {[...programs.map(([name]) => name), 'Other projects'].map(group => {
      const rows = items.filter(i => i.group === group)
      if (!rows.length) return null
      const ids = rows.map(i => i.id)
      const n = ids.filter(id => picked.has(id)).length
      const all = n === ids.length
      return <section key={group} aria-label={group} className={dropdown ? 'border-t pt-2' : 'rounded-lg border border-slate-200 px-3 py-2'}>
        <div className="flex items-center gap-2 text-xs">
          <strong className="text-slate-800">{group}</strong>
          <span className="text-slate-500">{n}/{rows.length}</span>
          <button type="button" className="ml-auto text-blue-700" aria-label={'Only ' + group}
            onClick={() => onChange(ids)}>Only</button>
          <button type="button" className="text-blue-700" aria-label={(all ? 'Clear ' : 'Select ') + group}
            onClick={() => onChange(all ? selected.filter(id => !ids.includes(id)) : Array.from(new Set([...selected, ...ids])))}>
            {all ? 'Clear' : 'Select all'}
          </button>
        </div>
        <div className={dropdown ? '' : 'mt-2 flex flex-wrap gap-2'}>
          {rows.map(item => <label key={item.id} className={dropdown ? '' : 'flex items-center gap-2 text-xs border rounded-md px-2 py-1 ' + (picked.has(item.id) ? 'border-blue-300 bg-blue-50' : 'border-slate-200')}>
            <input type="checkbox" aria-label={'Include project ' + item.title} checked={picked.has(item.id)}
              onChange={e => onChange(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}/>
            {item.title}
          </label>)}
        </div>
      </section>
    })}
  </div>
  return dropdown ? <details className="commercial-picker">
    <summary>Projects<span>{count === items.length ? 'All' : count + ' selected'}</span></summary>
    <div className="commercial-picker-menu" style={{right:0,left:'auto',width:350}}>{controls}{groups}</div>
  </details> : <div aria-label="Client projects">{controls}{groups}</div>
}
