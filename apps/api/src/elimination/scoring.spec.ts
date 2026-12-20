import assert from 'node:assert/strict'
import test from 'node:test'
import { complete, defaults, replay, score } from './scoring'

const roster = ['a','b','c','d','e']
const results = roster.map((userId,i) => ({userId, placement: i + 1, kills: [0,4,0,1,2][i]}))

test('ceil cut, placement tiebreak and input order independence', () => {
  const rows = score(defaults, [...results].reverse())
  assert.deepEqual(rows.map(r => r.points), [10,10,5,5,5])
  assert.deepEqual(rows.map(r => r.userId), roster)
  assert.deepEqual(rows.filter(r => r.eliminated).map(r => r.userId), ['d','e'])
  assert.equal(score({...defaults, cutPercent:100},results).filter(r=>!r.eliminated).length,1)
  assert.equal(score({...defaults, placementPoints:[1], killPoints:2},results)[0].points,8)
})

test('replay resets scores and never resurrects eliminated players', () => {
  const sheets = [
    {round:1,results},
    {round:2,results:results.slice(0,3).map(row=>({...row,kills:row.userId==='c'?9:0}))},
    {round:3,results:[{userId:'a',placement:1,kills:0},{userId:'c',placement:2,kills:0}]},
  ]
  const final = replay(defaults,roster,sheets)
  assert.deepEqual(final.survivors,['a'])
  assert.deepEqual(replay(defaults,roster,sheets),final)
  assert.throws(()=>replay(defaults,roster,[sheets[0],{round:2,results}]))
})

test('incomplete or duplicate sheets cannot settle', () => {
  assert.ok(complete(roster,results))
  assert.ok(!complete(roster,results.slice(1)))
  for (const change of [{userId:'b'},{placement:2},{placement:6},{kills:-1}]) {
    assert.ok(!complete(roster,[{...results[0],...change},...results.slice(1)]))
  }
})
