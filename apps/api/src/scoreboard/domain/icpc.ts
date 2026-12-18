type Team = { id: string, name: string }
type Run = { teamId: string, label: string, sequence: number, recordedAt: Date }
type Revision = {
  attemptSequence: number
  revision: number
  recordedAt: Date
  decision: 'PENDING' | 'AC' | 'WA' | 'TLE' | 'MLE' | 'RTE' | 'CE'
}

function cell(label: string) {
  return {
    label, attempts: 0, pending: 0, rejected: 0,
    solvedMinute: null as number | null, firstSolve: false,
  }
}

export function standings(start: Date, teams: Team[], labels: string[], runs: Run[], revisions: Revision[], cutoff?: Date) {
  const latest = new Map<number, Revision>()
  for (const event of revisions) {
    if (cutoff && event.recordedAt >= cutoff) continue
    const previous = latest.get(event.attemptSequence)
    if (!previous || event.revision > previous.revision) latest.set(event.attemptSequence, event)
  }

  const rows = teams.map(({ id, name }) => ({
    id, name, solved: 0, penalty: 0, lastSolve: null as number | null,
    problems: labels.map(cell), rank: 0,
  }))
  const byTeam = new Map(rows.map(row => [row.id, row]))
  const columns = new Map(labels.map((label, index) => [label, index]))
  const solved = new Set<string>()
  const ordered = [...runs].sort((a, b) =>
    a.recordedAt.getTime() - b.recordedAt.getTime() || a.sequence - b.sequence)

  for (const run of ordered) {
    const row = byTeam.get(run.teamId)
    const index = columns.get(run.label)
    if (!row || index === undefined) throw new Error('Attempt references missing team or problem')
    const problem = row.problems[index]
    if (problem.solvedMinute !== null) continue
    problem.attempts++
    const decision = cutoff && run.recordedAt >= cutoff ? 'PENDING' : latest.get(run.sequence)?.decision
    if (!decision || decision === 'PENDING') {
      problem.pending++
    } else if (decision === 'AC') {
      const minute = Math.floor((run.recordedAt.getTime() - start.getTime()) / 60000)
      problem.solvedMinute = minute
      problem.firstSolve = !solved.has(run.label)
      solved.add(run.label)
      row.solved++
      row.lastSolve = minute
      row.penalty += minute + problem.rejected * 20
    } else if (decision !== 'CE') {
      problem.rejected++
    }
  }

  type Row = typeof rows[number]
  const compare = (a: Row, b: Row) => b.solved - a.solved || a.penalty - b.penalty ||
    (a.lastSolve ?? 0) - (b.lastSolve ?? 0)
  rows.sort((a, b) => compare(a, b) || a.name.localeCompare(b.name, 'en-US') || a.id.localeCompare(b.id))
  rows.forEach((row, index) => {
    const previous = rows[index - 1]
    row.rank = previous && compare(previous, row) === 0 ? previous.rank : index + 1
  })
  return rows
}
