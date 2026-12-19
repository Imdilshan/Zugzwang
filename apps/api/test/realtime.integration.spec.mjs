import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { io } from 'socket.io-client'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'
import { RedisService } from '../dist/common/redis/redis.module.js'

const config = runtimeConfig()
const base = 'http://127.0.0.1:' + config.PORT
const replica = 'http://127.0.0.1:4317'

async function until(check, message) {
  const end = Date.now() + 20000
  while (Date.now() < end) {
    if (await check()) return
    await wait(100)
  }
  assert.fail(message)
}

async function request(path, token, body, expected = body ? 201 : 200) {
  const headers = { 'content-type': 'application/json', 'x-csrf': '1' }
  if (token) headers.authorization = 'Bearer ' + token
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) })
  const data = await response.json()
  assert.equal(response.status, expected, path + ' ' + data.code)
  return data
}

test('two instances deliver authorized changes, recover projections and replay frozen contests', async t => {
  const db = new PrismaService(config)
  const redis = new RedisService(config)
  const ids = []
  const sockets = []
  const contests = []
  const child = spawn(process.execPath, ['dist/main.js'], {
    env: { ...config, PORT: '4317' }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    child.kill('SIGKILL')
    redis.onModuleDestroy()
    for (const contestId of contests) {
      await db.outbox.deleteMany({ where: { aggregate: 'contest:' + contestId } })
      for (const model of [db.verdict, db.attempt, db.member, db.team, db.assignment, db.problem]) {
        await model.deleteMany({ where: { contestId } })
      }
      await db.contest.delete({ where: { id: contestId } })
    }
    await db.rating.deleteMany({ where: { userId: { in: ids } } })
    await db.session.deleteMany({ where: { userId: { in: ids } } })
    await db.user.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  })
  await redis.onModuleInit()
  await until(async () => {
    assert.equal(child.exitCode, null)
    return fetch(replica + '/users/me').then(response => response.status === 401, () => false)
  }, 'replica startup')
  async function account() {
    const credentials = { email: randomUUID() + '@example.org', password: randomUUID() }
    const { id } = await request('/auth/register', null, { ...credentials, handle: randomUUID().slice(0, 8) })
    ids.push(id)
    return (await request('/auth/login', null, credentials, 200)).accessToken
  }
  const owner = await account()
  const player = await account()
  await db.user.update({ where: { id: ids[0] }, data: { role: 'ORGANIZER' } })
  const ticket = (await request('/realtime/ticket')).token
  async function connect(url, token, reject = false) {
    const socket = io(url, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true })
    sockets.push(socket)
    await once(socket, reject ? 'connect_error' : 'connect', { signal: AbortSignal.timeout(5000) })
    return socket
  }
  await connect(base, 'invalid', true)
  const first = await connect(base, ticket)
  const second = await connect(replica, ticket)
  const staff = await connect(replica, owner)
  const messages = [[], [], []]
  const listeners = [first, second, staff]
  listeners.forEach((socket, i) => socket.on('changed', event => messages[i].push(event)))
  const subscribe = (socket, target) => socket.timeout(5000).emitWithAck('subscribe', target)
  const ladder = { type: 'ladder', category: 'BULLET' }
  await subscribe(first, ladder)
  await subscribe(second, ladder)
  await request('/chess/ladders/BULLET/join', player, {})
  await until(() => messages.slice(0,2).every(events => events.some(e => e.room === 'ladder:BULLET')), 'ladder updates')
  assert.ok((await subscribe(second, ladder)).snapshot.rows.some(row => row.userId === ids[1]))

  async function create() {
    const contest = await request('/contests', owner, {
      title: 'Live', startAt: new Date(Date.now() + 60000).toISOString(),
      problems: [{ label: 'A', statement: 'A' }],
    })
    contests.push(contest.id)
    await request('/contests/' + contest.id + '/schedule', owner, {})
    return contest.id
  }
  const id = await create()
  const root = '/contests/' + id
  const target = { type: 'contest', id }
  const live = { ...target, live: true }
  const publicRoom = 'contest:' + id + ':public'
  const current = () => request(root + '/scoreboard')
  const setTimes = data => db.contest.update({ where: { id }, data })
  await request(root + '/join', player, { name: 'Team' })
  assert.equal((await subscribe(second, live)).error, 'FORBIDDEN')
  assert.ok((await subscribe(await connect(base, player), live)).error)
  await subscribe(first, target)
  await subscribe(second, target)
  await subscribe(staff, live)
  await setTimes({ startAt: new Date(Date.now() - 60000) })
  await request(root + '/freeze', player, {}, 403)
  await Promise.all([1,2].map(() => request(root + '/freeze', owner, {})))
  const attempt = await request(root + '/attempts', player, { label: 'A', requestId: randomUUID() })
  const pending = await request(root + '/attempts', player, { label: 'A', requestId: randomUUID() })
  const prefix = 'zz:{' + publicRoom + '}:'
  await until(async () => {
    const { version } = await subscribe(second, target)
    return messages.slice(0,2).every(events => events.some(e => e.room === publicRoom && e.version === version))
  }, 'both public rooms updated')
  const frozen = await current()
  assert.equal(frozen.rows[0].problems[0].pending, 2)
  assert.equal(await redis.client.zcard(prefix + 'rank'), 1)
  await request(root + '/reveal', owner, {}, 409)
  const before = messages[1].length
  const decision = await request(root + '/attempts/' + attempt.sequence + '/verdicts', owner,
    { decision: 'AC', expectedRevision: 0 })
  await until(async () => {
    const { version } = await subscribe(staff, live)
    return messages[2].some(e => e.version === version)
  }, 'staff update')
  assert.equal(messages[1].length, before)
  assert.deepEqual(await current(), frozen)
  assert.equal((await request(root + '/replay?sequence=' + attempt.sequence, owner)).rows[0].solved, 0)
  assert.equal((await request(root + '/replay?sequence=' + decision.sequence, owner)).rows[0].solved, 1)
  await request(root + '/replay', player, undefined, 403)
  second.disconnect()
  const reconnected = await connect(replica, ticket)
  assert.deepEqual((await subscribe(reconnected, target)).snapshot, frozen)
  await redis.client.del(prefix + 'rank', prefix + 'rows', prefix + 'meta')
  assert.deepEqual(await current(), frozen)
  await setTimes({ endAt: new Date() })
  await request(root + '/reveal', owner, {}, 409)
  await request(root + '/attempts/' + pending.sequence + '/verdicts', owner,
    { decision: 'WA', expectedRevision: 0 })
  await Promise.all([1,2].map(() => request(root + '/reveal', owner, {})))
  await until(async () => await redis.client.zcard(prefix + 'rank') === 1, 'projection recovery')
  const final = await current()
  assert.equal(final.state, 'FINALIZED')
  assert.equal(final.rows[0].solved, 1)
  assert.deepEqual(final.rows, (await request(root + '/replay', owner)).rows)
  assert.equal(await db.outbox.count({ where: { aggregate: 'contest:' + id, kind: 'contest.finalized' } }), 1)
  const delayed = await create()
  const past = new Date(Date.now() - 10000)
  await db.contest.update({ where: { id: delayed }, data: {
    startAt: past, freezeAt: past, endAt: past, revealAt: past,
  } })
  await until(async () => (await db.contest.findUnique({ where: { id: delayed } })).state === 'FINALIZED', 'late jobs')
  const events = await db.outbox.findMany({ where: { aggregate: 'contest:' + delayed }, orderBy: { version: 'asc' } })
  assert.deepEqual(events.map(e => e.kind), ['contest.scheduled','contest.running','contest.frozen','contest.ended','contest.finalized'])
  await until(async () => await redis.client.hget('zz:published', 'contest:' + delayed) === '5', 'stream delivery')
  const entries = await redis.client.xrange('zz:events', '-', '+')
  const versions = entries.map(([, fields]) => JSON.parse(fields[1]))
    .filter(event => event.aggregate === 'contest:' + delayed).map(event => event.version)
  assert.deepEqual(versions, [1, 2, 3, 4, 5])
  await db.session.updateMany({ where: { userId: ids[0] }, data: { revokedAt: new Date() } })
  assert.ok((await subscribe(staff, live)).error)
  await until(() => !staff.connected, 'revoked staff disconnected')
})
