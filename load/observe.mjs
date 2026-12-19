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
let frozenRows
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

async function player(role) {
  const handle = 'bench_' + randomUUID().slice(0, 8)
  const credentials = { email: handle + '@example.test', password: randomUUID() }
  const { id } = await api('/auth/register', null, { handle, ...credentials })
  if (role) await db.user.update({ where: { id }, data: { role } })
  const user = { id, ...await api('/auth/login', null, credentials) }
  await api(ladder + '/join', user, {})
  return user
}

async function spectator(index, id, token) {
  const socket = io(base, { forceNew: true, transports: ['websocket'], auth: { token }, reconnection: false })
  await new Promise((resolve, reject) => socket.once('connect', resolve).once('connect_error', reject))
  const room = index % 2 ? { type: 'ladder', category: 'BLITZ' } : { type: 'contest', id }
  const ack = await socket.timeout(10000).emitWithAck('subscribe', room)
  assert.ok(ack.room)
  if (ack.snapshot.frozen) assert.deepEqual(ack.snapshot.rows, frozenRows)
  connected++
  socket.once('disconnect', () => {
    connected--
    if (measuring) min = Math.min(min, connected)
  })
  socket.on('changed', async event => {
    changes++
    if (index !== 0 || !measuring) return
    try {
      assert.equal(event.room, 'contest:' + id + ':public')
      const board = await api('/contests/' + id + '/scoreboard')
      if (board.frozen) {
        frozenRows ??= board.rows
        assert.deepEqual(board.rows, frozenRows)
      } else if (board.state === 'RUNNING') {
        snapshots.push({ time: Date.now(), solved: board.rows[0].problems[0].solvedMinute !== null })
      }
    } catch (error) {
      failures++
      console.error(error.message.slice(0, 100))
    }
  })
  clients[index]?.disconnect()
  clients[index] = socket
}

async function populate(id) {
  const { token } = await api('/realtime/ticket')
  for (let i = 0; i < 500; i += 10) {
    await Promise.all(Array.from({ length: 10 }, (_, j) => spectator(i + j, id, token)))
  }
  assert.equal(connected, 500)
}

async function main() {
  assert.equal((await db.$queryRaw`SHOW track_commit_timestamp`)[0].track_commit_timestamp, 'on')
  const owner = await player('ORGANIZER')
  const a = await player()
  const b = await player()
  const problems = Array.from({length:20}, (_,i) => ({label:String.fromCharCode(65+i), statement:'Benchmark'}))
  const start = Date.now() + 20000
  const { id } = await api('/contests', owner, {
    title: 'Load ' + randomUUID(), startAt: new Date(start).toISOString(), durationMinutes: 9,
    freezeMinutes: 4, revealAt: new Date(start + 550000).toISOString(), problems,
  })
  const root = '/contests/' + id
  await api(root + '/schedule', owner, {})
  await api(root + '/join', a, { name: 'Solo' })
  await populate(id)
  assert.ok(Date.now() < start)
  await sleep(start - Date.now() + 100)
  const attempts = []
  for (const {label} of problems) {
    const attempt = await api(root + '/attempts', a, {label,requestId:randomUUID()})
    attempts.push(attempt.sequence)
  }
  const fixture = {id, attempts, token:owner.accessToken}
  const begin = Date.now()
  measuring = true
  await writeFile(file, 'const fixture = ' + JSON.stringify(fixture) + ';\n', { mode:0o600,flag:'wx' })
  console.log('Ready', connected, new Date().toISOString())
  const until = ms => sleep(Math.max(0, begin + ms - Date.now()))
  for (let i = 1; i <= 10; i++) {
    await until(i * 60000 - 20000)
    if (i % 2 && i < 10) {
      const game = await api('/chess/reports', a, {
        opponentId:b.id, color:'WHITE', outcome:'WIN', baseSeconds:300, incrementSeconds:0,
        finishedAt:new Date(Date.now()-5000).toISOString(),
      })
      const confirm = () => api('/chess/reports/' + game.id + '/confirm', b, {})
      await Promise.all([confirm(),confirm()])
      assert.equal(await db.history.count({where:{reportId:game.id}}),2)
    }
    if (i === 9) await populate(id)
    const board = await api(root + '/scoreboard')
    if (board.frozen) {
      frozenRows ??= board.rows
      assert.deepEqual(board.rows,frozenRows)
    }
    console.log({ minute:i, connected, changes, state:board.state, failures })
  }
  await until(610000)
  measuring = false
  const final = await api(root + '/scoreboard')
  assert.equal(final.state,'FINALIZED')
  assert.equal(min,500)
  assert.equal(failures,0)
  assert.ok(frozenRows)
  const revisions = await db.$queryRaw`
    SELECT decision, "attemptSequence", "recordedAt", pg_xact_commit_timestamp(xmin) AS committed
    FROM "Verdict" WHERE "contestId" = ${id}::uuid ORDER BY sequence`
  assert.equal(revisions.length,5200)
  const cutoff = Date.parse(final.freezeAt)
  const visible = revisions.filter(row=>row.recordedAt.getTime()<cutoff)
  // The freeze transition can be sequenced before or after a concurrent judgment.
  const [last] = await db.verdict.findMany({where:{contestId:id,recordedAt:{lt:new Date(cutoff)}},orderBy:{sequence:'desc'},take:1})
  const replay = await api(root + '/replay?sequence=' + last.sequence,owner)
  assert.deepEqual(replay.rows,frozenRows)
  assert.deepEqual((await api(root + '/replay',owner)).rows,final.rows)
  const probes = visible.filter(row=>row.attemptSequence===attempts[0])
  const lag = probes.map((row,i)=>{
    const time = row.committed.getTime()
    const sample = snapshots.find(s=>s.time>=time && s.time<(probes[i+1]?.committed.getTime()??cutoff) && s.solved===(row.decision==='AC'))
    assert.ok(sample,'Missing visibility sample ' + i)
    return sample.time-time
  }).sort((a,b)=>a-b)
  const p95 = lag[Math.ceil(lag.length*.95)-1]
  console.log({min,changes,failures,checks:probes.length,p95,max:lag.at(-1),replay:'matched'})
  assert.ok(p95<1000)
}

try { await main() }
finally {
  for (const socket of clients) socket.disconnect()
  await unlink(file).catch(error=>{ if(error.code!=='ENOENT') throw error })
  await db.$disconnect()
}
