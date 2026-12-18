import assert from 'node:assert/strict'
import { test } from 'node:test'
import { categoryFor, preview, rateGame } from './glicko'

const player = { rating: 1500, rd: 350, volatility: 0.06, ratedAt: null }

test('scalachess standard advantage fixture and positive gain regulation', () => {
  const { white, black } = rateGame(player, player, 1, 'BLITZ')
  assert.ok(Math.abs((white.rating - 1500) / 1.01 - 158.56) < 0.005)
  assert.ok(Math.abs(black.rating - 1341.44) < 0.005)
  assert.equal(white.rd, black.rd)
  const rapid = rateGame(player, player, 1, 'RAPID')
  assert.ok(Math.abs((rapid.white.rating - 1500) / 1.025 - 158.56) < 0.005)
  assert.equal(rapid.black.rating, black.rating)
  assert.ok(rateGame(player, player, 0, 'BLITZ').black.rating > white.rating)
  assert.ok(rateGame(player, player, 0.5, 'BLITZ').white.rating < 1500)
})

test('inactivity, exact provisional threshold and bounds', () => {
  const at = new Date(86400000)
  assert.equal(preview({ ...player, rd: 110 }, at).provisional, true)
  assert.equal(preview({ ...player, rd: 109.99 }, at).provisional, false)
  assert.equal(preview({ ...player, rd: 44 }, at).rd, 45)
  assert.equal(preview({ ...player, rd: 500, ratedAt: new Date(0) }, at).rd, 500)
  const aged = preview({ ...player, ratedAt: new Date(0) }, at)
  assert.ok(Math.abs(aged.rd ** 2 - 350 ** 2 - 0.21436 * (173.7178 * 0.06) ** 2) < 1e-9)
})

test('clock boundaries and increment', () => {
  assert.deepEqual([29,30,179,180,479,480,1499,1500].map(s => categoryFor(s, 0)),
    ['ULTRABULLET','BULLET','BULLET','BLITZ','BLITZ','RAPID','RAPID','CLASSICAL'])
  assert.equal(categoryFor(300, 3), 'BLITZ')
})
