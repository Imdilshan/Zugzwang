import test from 'node:test'
import assert from 'node:assert/strict'
import { standings } from './icpc'

const teams = ['a', 'b', 'c', 'd'].map(id => ({ id, name: id }))
type Decision = Parameters<typeof standings>[4][number]['decision']
function fixture(events: [string, string, number, Decision][]) {
  const runs = events.map(([teamId, label, ms], sequence) => ({ teamId, label, recordedAt: new Date(ms), sequence }))
  const revisions = events.map((event, attemptSequence) => ({
    attemptSequence, revision: 1, decision: event[3], recordedAt: new Date(event[2]),
  }))
  return { runs, revisions, board: (cutoff?: Date) => standings(new Date(0), teams, ['A','B'], runs, revisions, cutoff) }
}

test('counts only eligible rejections before the first AC, including minute zero', () => {
  const { board } = fixture([
    ['a','A',1,'CE'], ['a','A',2,'PENDING'], ['a','A',3,'WA'], ['a','A',4,'TLE'],
    ['a','A',5,'MLE'], ['a','A',6,'RTE'], ['a','A',59999,'AC'], ['a','A',60000,'AC'],
    ['a','B',60000,'WA'], ['b','B',60000,'AC'],
  ])
  const [b,a] = board()
  assert.equal(b.penalty, 1)
  assert.equal(a.penalty, 80)
  assert.equal(a.solved, 1)
  assert.deepEqual(a.problems[0], {
    label: 'A', attempts: 7, pending: 1, rejected: 4, solvedMinute: 0, firstSolve: true,
  })
})

test('last solve minute breaks penalty ties and exact ties skip ranks', () => {
  const { board } = fixture([
    ['c','A',60000,'AC'], ['c','B',240000,'AC'],
    ['b','A',120000,'AC'], ['b','B',180000,'AC'],
    ['a','A',120001,'AC'], ['a','B',180001,'AC'], ['d','A',0,'AC'],
  ])
  assert.deepEqual(board().map(r => [r.name,r.rank]), [['a',1],['b',1],['c',3],['d',4]])
})

test('revisions replay by submission order and cutoff masks both rejudges and later solves', () => {
  const { runs, revisions, board } = fixture([
    ['a','A',0,'AC'], ['b','A',0,'AC'], ['a','B',20,'AC'], ['a','B',21,'WA'],
  ])
  runs.reverse()
  revisions.unshift({ attemptSequence: 0, decision: 'WA', revision: 2, recordedAt: new Date(20) })
  const frozen = board(new Date(20))
  assert.equal(frozen[0].problems[0].firstSolve, true)
  assert.equal(frozen[0].problems[1].pending, 2)
  assert.equal(frozen[0].problems[1].rejected, 0)
  assert.equal(board().find(row => row.id === 'b')?.problems[0].firstSolve, true)
})
