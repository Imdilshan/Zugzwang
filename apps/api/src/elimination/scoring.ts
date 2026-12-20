export const defaults = { placementPoints: [10, 6, 5, 4, 3, 2, 1, 1], killPoints: 1, cutPercent: 25 }
export type Result = { userId: string, placement: number, kills: number }
type Rules = typeof defaults

export function complete(roster: string[], results: Result[]) {
  const remaining = new Set(roster)
  const places = new Set<number>()
  for (const { userId, placement, kills } of results) {
    if (!remaining.delete(userId) || !Number.isInteger(placement) || placement < 1 ||
        placement > roster.length || places.has(placement) || !Number.isSafeInteger(kills) || kills < 0) return false
    places.add(placement)
  }
  return !remaining.size && roster.length === results.length && roster.length >= 2
}

export function score(rules: Rules, results: Result[]) {
  const count = Math.min(results.length - 1, Math.ceil(results.length * rules.cutPercent / 100))
  return results.map(row => ({
    ...row, points: (rules.placementPoints[row.placement - 1] ?? 0) + row.kills * rules.killPoints,
  })).sort((a,b) => b.points - a.points || a.placement - b.placement)
    .map((row,index) => ({ ...row, rank: index + 1, eliminated: index >= results.length - count }))
}

export function replay(rules: Rules, roster: string[], sheets: {round: number, results: Result[]}[]) {
  let survivors = [...roster]
  const rounds = sheets.map(({round, results}, index) => {
    if (round !== index + 1 || !complete(survivors, results)) throw new Error('Invalid elimination history')
    const rows = score(rules, results)
    survivors = rows.filter(row => !row.eliminated).map(row => row.userId)
    return { round, rows }
  })
  return { rounds, survivors }
}
