import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'

const config = runtimeConfig()
const base = 'http://127.0.0.1:' + config.PORT

async function request(path, token, body, expected = body ? 201 : 200) {
  const headers = { 'content-type': 'application/json', 'x-csrf': '1' }
  if (token) headers.authorization = 'Bearer ' + token
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body),
  })
  const data = await response.json()
  assert.equal(response.status, expected, path + ' returned ' + response.status + ' ' + data.code)
  return data
}

test('manual reports, concurrency, rollback, cap, disputes and job expiry', async t => {
  const db = new PrismaService(config)
  const ids = []
  t.after(async () => {
    const reports = await db.report.findMany({ where: { reporterId: { in: ids } } })
    await db.outbox.deleteMany({ where: { aggregate: { in: reports.map(r => 'report:' + r.id) } } })
    await db.history.deleteMany({ where: { userId: { in: ids } } })
    await db.report.deleteMany({ where: { reporterId: { in: ids } } })
    await db.rating.deleteMany({ where: { userId: { in: ids } } })
    await db.pairDay.deleteMany({ where: { pair: ids.slice(0, 2).sort().join(':') } })
    await db.session.deleteMany({ where: { userId: { in: ids } } })
    await db.user.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  })
  async function player() {
    const credentials = { email: randomUUID() + '@example.org', password: randomUUID() }
    const user = await request('/auth/register', null, { ...credentials, handle: randomUUID().slice(0, 8) })
    ids.push(user.id)
    return (await request('/auth/login', null, credentials, 200)).accessToken
  }
  const a = await player()
  const b = await player()
  const admin = await player()
  await db.user.update({ where: { id: ids[2] }, data: { role: 'ADMIN' } })
  const ladder = '/chess/ladders/BLITZ'
  const reports = '/chess/reports'
  const game = n => ({
    opponentId: ids[1], color: 'BLACK', outcome: 'WIN', baseSeconds: 300, incrementSeconds: 3,
    finishedAt: new Date(Date.UTC(2025, 1, 1, 12, n)).toISOString(), pgn: 'private evidence',
  })
  const submit = n => request(reports, a, game(n))
  const confirm = (report, status) => request(reports + '/' + report.id + '/confirm', b, {}, status)
  await request(ladder + '/join', null, {}, 401)
  await request(reports, a, { ...game(1), opponentId: ids[0] }, 400)
  await request(reports, a, game(1), 409)
  for (const token of [a, b]) {
    const row = await request(ladder + '/join', token, {})
    assert.deepEqual([row.rating, row.rd, row.volatility, row.provisional], [1500, 500, 0.09, true])
    await request('/chess/ladders/RAPID/join', token, {})
  }

  const first = await submit(1)
  assert.equal(Date.parse(first.expiresAt) - Date.parse(first.createdAt), 86400000)
  await request(reports, b, { ...game(1), opponentId: ids[0], color: 'WHITE' }, 409)
  await request(reports + '/' + first.id + '/confirm', a, {}, 403)
  assert.deepEqual(await request(reports, admin), [])
  await Promise.all([confirm(first), confirm(first)])
  const profile = await request('/chess/ladders/profiles/' + ids[0] + '/ratings')
  assert.equal(profile.find(row => row.category === 'BLITZ').version, 1)
  assert.ok(profile.every(row => !('email' in row)))
  const [received] = await request(reports, b)
  assert.deepEqual(received.reporter, { handle: profile[0].handle })
  assert.deepEqual(Object.keys(received.opponent), ['handle'])
  const history = id => request(ladder + '/' + id + '/history')
  const winner = await history(ids[0])
  assert.equal(winner.length, 1)
  assert.ok(winner[0].after.rating > 1500)
  assert.ok((await history(ids[1]))[0].after.rating < 1500)
  assert.ok(!JSON.stringify(winner).includes('evidence'))
  assert.equal((await request(ladder)).find(row => row.userId === ids[0]).version, 1)
  assert.equal((await request('/chess/ladders/RAPID/join', a, {})).version, 0)
  assert.equal(await db.outbox.count({ where: { aggregate: 'report:' + first.id } }), 2)

  const second = await submit(2)
  const aggregate = 'report:' + second.id
  const conflict = await db.outbox.create({ data: { aggregate, version: 2, kind: 'test', payload: {} } })
  await confirm(second, 500)
  assert.equal((await history(ids[0])).length, 1)
  assert.equal((await history(ids[1])).length, 1)
  assert.equal((await db.report.findUniqueOrThrow({ where: { id: second.id } })).status, 'PENDING')
  await db.outbox.delete({ where: { id: conflict.id } })
  await confirm(second)

  for (const [n, decision] of [[3, 'VOID'], [4, 'APPROVE']]) {
    const report = await submit(n)
    const path = reports + '/' + report.id
    await request(path + '/dispute', b, { reason: 'check result' })
    await confirm(report, 409)
    await request(reports + '/disputes', a, undefined, 403)
    assert.ok((await request(reports + '/disputes', admin)).some(r => r.id === report.id))
    const input = { reason: 'evidence reviewed', decision }
    await request(path + '/resolve', a, input, 403)
    await request(path + '/resolve', admin, input)
  }
  const fourth = await submit(5)
  const fifth = await submit(6)
  await Promise.all([confirm(fourth), confirm(fifth)])
  const sixth = await request(reports, a, { ...game(7), baseSeconds: 600 })
  assert.equal((await confirm(sixth, 409)).code, 'PAIR_LIMIT')
  assert.deepEqual((await history(ids[0])).map(row => row.version), [1, 2, 3, 4, 5])

  const late = await submit(8)
  const queued = await submit(9)
  await db.report.updateMany({
    where: { id: { in: [late.id, queued.id] } }, data: { expiresAt: new Date(0) },
  })
  assert.equal((await confirm(late, 409)).code, 'REPORT_EXPIRED')
  const deadline = Date.now() + 25000
  while (Date.now() < deadline) {
    const row = await db.report.findUniqueOrThrow({ where: { id: queued.id } })
    if (row.status === 'EXPIRED') break
    await wait(250)
  }
  assert.equal((await db.report.findUniqueOrThrow({ where: { id: queued.id } })).status, 'EXPIRED')
  assert.equal((await history(ids[1])).length, 5)
})
