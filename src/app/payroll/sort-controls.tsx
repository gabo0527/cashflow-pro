'use client'

import { useState } from 'react'

export type SortDirection = 'asc' | 'desc'
export type SortChoice<Key extends string = string> = { value: Key; label: string; format: 'date' | 'text' | 'number' }

export const payrollCollator = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' })
export const sortMultiplier = (direction: SortDirection) => direction === 'desc' ? -1 : 1

export function usePayrollSort<Key extends string>(
  choices: readonly SortChoice<Key>[], initialValue: Key, initialDirection: SortDirection,
) {
  const [sort, setSort] = useState({ value: initialValue, direction: initialDirection })
  const format = choices.find(option => option.value === sort.value)?.format
  const orderLabels = format === 'date' ? ['Oldest first', 'Newest first'] :
    format === 'number' ? ['Low to high', 'High to low'] : ['A to Z', 'Z to A']
  const controls = <>
    <label>Sort by<select value={sort.value} onChange={event => {
      const option = choices.find(choice => choice.value === event.target.value)
      if (option) setSort({ value: option.value, direction: option.format === 'date' ? 'desc' : 'asc' })
    }}>{choices.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    <label>Sort order<select value={sort.direction} onChange={event => setSort({
      ...sort, direction: event.target.value === 'desc' ? 'desc' : 'asc',
    })}>
      <option value="asc">{orderLabels[0]}</option><option value="desc">{orderLabels[1]}</option>
    </select></label>
  </>
  return { ...sort, controls }
}
