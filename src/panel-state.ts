import { useEffect, useState } from 'react'

// DSH unmounts the slot in chat. Only keep filters in this tab's module.
// Never retain results, IDs, account data, confirmations or mutation fields.
const filters = new Map<string, unknown>()
let generation = 0
export function clearFilters() {
  generation++
  filters.clear()
}
export function useFilter<T>(name: string, initial: T, normalize?: (value: T) => T) {
  const session = generation
  const [value, set] = useState<T>(() => (filters.has(name) ? (filters.get(name) as T) : initial))
  useEffect(() => {
    if (session === generation) filters.set(name, normalize ? normalize(value) : value)
  }, [name, value, session, normalize])
  return [value, set] as const
}
