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

test('two instances deliver ladder changes, recover snapshots and reject revoked sessions', async t => {
  const db = new PrismaService(config)
  const redis = new RedisService(config)
  const ids = []
  const sockets = []
  const child = spawn(process.execPath, ['dist/main.js'], {
    env: { ...config, PORT: '4317' }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  t.after(async () => {
    for (const socket of sockets) socket.disconnect()
    child.kill('SIGKILL')
    redis.onModuleDestroy()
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
  const member = await account()
  const player = await account()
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
  const signedIn = await connect(replica, member)
  const messages = [[], [], []]
  const listeners = [first, second, signedIn]
  listeners.forEach((socket, i) => socket.on('changed', event => messages[i].push(event)))
  const subscribe = (socket, target) => socket.timeout(5000).emitWithAck('subscribe', target)
  const ladder = { type: 'ladder', category: 'BULLET' }
  await subscribe(first, ladder)
  await subscribe(second, ladder)
  await request('/chess/ladders/BULLET/join', player, {})
  await until(() => messages.slice(0,2).every(events => events.some(e => e.room === 'ladder:BULLET')), 'ladder updates')
  assert.ok((await subscribe(second, ladder)).snapshot.rows.some(row => row.userId === ids[1]))

  assert.ok((await subscribe(signedIn, ladder)).room)
  assert.equal((await subscribe(second, {type:'unknown'})).error, 'INVALID_INPUT')
  second.disconnect()
  const reconnected = await connect(replica, ticket)
  const prefix = 'zz:{ladder:BULLET}:'
  await redis.client.del(prefix+'rank',prefix+'rows',prefix+'meta')
  const snapshot = (await subscribe(reconnected, ladder)).snapshot
  assert.ok(snapshot.rows.some(row => row.userId === ids[1]))
  await db.session.updateMany({where:{userId:ids[0]},data:{revokedAt:new Date()}})
  await until(() => !signedIn.connected, 'revoked session disconnected')
})
