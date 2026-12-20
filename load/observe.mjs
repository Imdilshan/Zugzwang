import { randomUUID } from 'node:crypto'
import { writeFile, unlink } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { io } from 'socket.io-client'
import { runtimeConfig } from './dist/common/config/config.js'
import { PrismaService } from './dist/common/prisma/prisma.service.js'

const config = runtimeConfig()
const db = new PrismaService(config)
const base = 'http://127.0.0.1:' + config.PORT
const ladder = '/chess/ladders/BLITZ'
const file = '/tmp/zz-fixture'
const clients = []
let connected = 0
let min = 500
let measuring = false
let changes = 0
const seconds = Number(process.argv[2])
assert.ok(Number.isInteger(seconds) && seconds >= 10 && seconds <= 600)
let failures = 0
const snapshots = []

async function api(path, user, body) {
  const res = await fetch(base + path, {
    method: body ? 'POST' : 'GET', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'X-CSRF': '1',
      ...(user && { authorization: 'Bearer ' + user.accessToken }) },
  })
  assert.ok(res.ok, path + ' returned ' + res.status)
  return res.json()
}

async function player() {
  const handle = 'bench_' + randomUUID().slice(0, 8)
  const credentials = { email: handle + '@example.test', password: randomUUID() }
  const { id } = await api('/auth/register', null, { handle, ...credentials })
  const user = { id, ...await api('/auth/login', null, credentials) }
  await api(ladder + '/join', user, {})
  return user
}

async function spectator(index, token) {
  const socket = io(base, { forceNew: true, transports: ['websocket'], auth: { token }, reconnection: false })
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('connect_error', reject))
  const room = { type: 'ladder', category: 'BLITZ' }
  const ack = await socket.timeout(10000).emitWithAck('subscribe', room)
  assert.ok(ack.room)
  connected++
  socket.once('disconnect', () => {
    connected--
    if (measuring) min = Math.min(min, connected)
  })
  socket.on('changed', async event => {
    changes++
    if (index !== 0 || !measuring) return
    try {
      assert.equal(event.room, 'ladder:BLITZ')
      const board = await api(ladder)
      snapshots.push({ time: Date.now(), versions: new Map(board.map(row => [row.userId, row.version])) })
    } catch (error) {
      failures++
      console.error(error.message.slice(0, 100))
    }
  })
  clients[index]?.disconnect()
  clients[index] = socket
}

async function populate() {
  const { token } = await api('/realtime/ticket')
  for (let i = 0; i < 500; i += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, j) => spectator(i + j, token)))
  }
  assert.equal(connected, 500)
}

async function main() {
  assert.equal((await db.$queryRaw`SHOW track_commit_timestamp`)[0].track_commit_timestamp, 'on')
  assert.equal(await db.user.count(), 0)
  const players = []
  for (let i = 0; i < 20; i++) players.push(await player())
  await populate()
  const fixture = { players, seconds }
  const begin = Date.now()
  measuring = true
  await writeFile(file, 'const fixture = ' + JSON.stringify(fixture) + ';\n', { mode:0o600,flag:'wx' })
  console.log('Ready', connected, new Date().toISOString())
  const until = ms => sleep(Math.max(0, begin + ms - Date.now()))
  if (seconds >= 540) {
    await until(520000)
    await populate()
  }
  await until(seconds * 1000 + 10000)
  measuring = false
  assert.equal(min, 500)
  assert.equal(failures, 0)
  const history = await db.$queryRaw`
    SELECT "userId", version, pg_xact_commit_timestamp(xmin) AS committed FROM "History"`
  const games = await db.report.count()
  assert.ok(games >= seconds * 5)
  assert.equal(history.length, 2 * games)
  const lag = history.map(row => {
    const time = row.committed.getTime()
    const sample = snapshots.find(s => s.time >= time && s.versions.get(row.userId) >= row.version)
    assert.ok(sample, 'Missing rating update')
    return sample.time - time
  }).sort((a, b) => a - b)
  const p95 = lag[Math.ceil(lag.length * .95) - 1]
  console.log({ min, changes, failures, games, p95, max: lag.at(-1) })
  assert.ok(p95 < 1000)
}

try { await main() }
finally {
  for (const socket of clients) socket.disconnect()
  await unlink(file).catch(error=>{ if(error.code!=='ENOENT') throw error })
  await db.$disconnect()
}
