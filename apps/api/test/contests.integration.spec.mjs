import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'

const config = runtimeConfig()
const base = 'http://127.0.0.1:' + config.PORT
async function request(path, actor, body, expected = body ? 201 : 200, method = body ? 'POST' : 'GET') {
  const headers = { 'content-type': 'application/json', 'x-csrf': '1' }
  if (actor) headers.authorization = 'Bearer ' + actor.accessToken
  const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) })
  const data = await response.json()
  if (!expected) return response.status
  assert.equal(response.status, expected, method + ' ' + path + ' ' + data.code)
  return data
}

test('contest roles, immutable attempts, competing judgments and freeze isolation', async t => {
  const db = new PrismaService(config)
  const ids = []
  let contestId
  t.after(async () => {
    if (contestId) {
      await db.outbox.deleteMany({ where: { aggregate: 'contest:' + contestId } })
      for (const model of [db.verdict, db.attempt, db.member, db.team, db.assignment, db.problem]) {
        await model.deleteMany({ where: { contestId } })
      }
      await db.contest.delete({ where: { id: contestId } })
    }
    await db.session.deleteMany({ where: { userId: { in: ids } } })
    await db.user.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  })
  async function account() {
    const credentials = { email: randomUUID() + '@example.org', password: randomUUID() }
    const { id } = await request('/auth/register', null, { ...credentials, handle: randomUUID().slice(0, 8) })
    ids.push(id)
    return { id, ...await request('/auth/login', null, credentials, 200) }
  }
  const owner = await account()
  const judge = await account()
  const alice = await account()
  const bob = await account()
  const carol = await account()
  await db.user.update({ where: { id: owner.id }, data: { role: 'ORGANIZER' } })
  const setup = {
    title: 'Winter final', startAt: new Date(Date.now() + 3600000).toISOString(),
    problems: [{ label: 'A', statement: 'Private statement' }, { label: 'B', statement: 'Second' }],
  }
  await request('/contests', alice, setup, 403)
  const draft = await request('/contests', owner, setup)
  contestId = draft.id
  const root = '/contests/' + contestId
  const board = () => request(root + '/scoreboard')
  const live = () => request(root + '/scoreboard/live', judge)
  assert.equal(Date.parse(draft.endAt) - Date.parse(draft.startAt), 300 * 60000)
  assert.equal(Date.parse(draft.endAt) - Date.parse(draft.freezeAt), 60 * 60000)
  await request(root + '/overview', null, undefined, 404)
  await request(root + '/scoreboard', null, undefined, 404)
  await request(root, owner, { ...setup, title: 'Final' }, 200, 'PUT')
  await request(root + '/staff', owner, { userId: judge.id, permission: 'JUDGE' })
  await request(root + '/entry', alice, undefined, 404)
  assert.deepEqual(await request(root + '/entry', judge), { permission: 'JUDGE' })
  assert.equal((await request('/contests/assigned', judge))[0].id, contestId)
  assert.deepEqual(await request('/contests/assigned', alice), [])
  await request(root + '/schedule', judge, {}, 403)
  await request(root + '/schedule', owner, {})
  assert.deepEqual((await request(root + '/overview')).problems, [])
  await request(root + '/join', judge, { name: 'Staff' }, 400)
  await request(root + '/join', alice, { name: 'Solo' })
  await request(root + '/teams', owner, { name: 'Duo', userIds: [bob.id, carol.id] })
  await request(root + '/join', carol, { name: 'Duplicate' }, 409)
  assert.deepEqual(await request(root + '/entry', alice), { team: 'Solo' })
  const attempts = root + '/attempts'
  const submission = { label: 'A', requestId: randomUUID(), note: 'private evidence' }
  await request(attempts, alice, submission, 409)
  const setTimes = data => db.contest.update({ where: { id: contestId }, data })
  await setTimes({ startAt: new Date(Date.now() - 615000) })
  assert.equal((await request(root + '/overview')).state, 'RUNNING')
  await request(attempts, null, submission, 401)
  await request(attempts, judge, submission, 403)
  await request(attempts, alice, { ...submission, recordedAt: new Date() }, 400)
  const submit = () => request(attempts, alice, submission)
  const [first, retry] = await Promise.all([submit(), submit()])
  assert.equal(first.sequence, retry.sequence)
  await request(attempts, alice, { ...submission, label: 'B' }, 409)
  const next = await request(attempts, alice, { label: 'A', requestId: randomUUID() })
  const verdict = (attempt, decision, expectedRevision, actor = judge, expected = 201) =>
    request(attempts + '/' + attempt.sequence + '/verdicts', actor, { decision, expectedRevision }, expected)
  await request(attempts, alice, undefined, 403)
  await request(root + '/scoreboard/live', alice, undefined, 403)
  await verdict(first, 'AC', 0, alice, 403)
  const race = await Promise.all([judge, owner].map(actor => verdict(first, 'WA', 0, actor, 0)))
  assert.deepEqual(race.sort(), [201, 409])
  await verdict(next, 'AC', 0)
  assert.equal((await board()).rows[0].penalty, 30)
  await verdict(first, 'AC', 1, owner)
  const snapshot = await board()
  assert.equal(snapshot.rows[0].penalty, 10)
  assert.equal(snapshot.rows[0].problems[0].attempts, 1)
  assert.equal(snapshot.rows[0].problems[0].firstSolve, true)
  assert.ok(!JSON.stringify(snapshot).includes('private evidence'))
  assert.equal((await request(attempts, judge)).length, 2)
  await setTimes({ freezeAt: new Date() })
  const frozen = await board()
  assert.equal(frozen.frozen, true)
  await verdict(first, 'WA', 2)
  assert.deepEqual(await board(), frozen)
  assert.equal((await live()).rows[0].penalty, 30)
  const hidden = await request(attempts, bob, { label: 'B', requestId: randomUUID() })
  await verdict(hidden, 'AC', 0)
  await request(attempts, carol, { label: 'B', requestId: randomUUID() })
  const duo = (await board()).rows.find(row => row.name === 'Duo')
  assert.equal(duo.problems[1].pending, 2)
  assert.equal(duo.solved, 0)
  assert.equal((await live()).rows.find(row => row.name === 'Duo').solved, 1)
  await setTimes({ endAt: new Date() })
  await request(attempts, alice, { label: 'B', requestId: randomUUID() }, 409)
  assert.equal((await board()).frozen, true)
  assert.equal(await db.verdict.count({ where: { contestId } }), 5)
  const contest = await db.contest.findUniqueOrThrow({ where: { id: contestId } })
  assert.equal(await db.outbox.count({ where: { aggregate: 'contest:' + contestId } }), contest.sequence)
})
