import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { test } from 'node:test'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'
import { RedisService } from '../dist/common/redis/redis.module.js'
import { runtimeConfig } from '../dist/common/config/config.js'

const config = runtimeConfig()
const base = 'http://127.0.0.1:' + config.PORT
const password = randomUUID()
const account = () => ({ email: randomUUID() + '@example.org', handle: randomUUID().slice(0, 8), password })

async function request(path, status, { method = 'GET', body, access, cookie, csrf = true } = {}) {
  const headers = { 'content-type': 'application/json' }
  if (access) headers.authorization = 'Bearer ' + access
  if (cookie) headers.cookie = cookie
  if (csrf) headers['x-csrf'] = '1'
  const response = await fetch(base + path, { method, headers, body: JSON.stringify(body) })
  const data = response.status === 204 ? null : await response.json()
  if (status) assert.equal(response.status, status, path + ' ' + response.status)
  if (!response.ok) {
    assert.equal(data.status, response.status)
    assert.equal(data.requestId, response.headers.get('x-request-id'))
    assert.ok(data.code && data.message)
  }
  assert.ok(!JSON.stringify(data).includes(password))
  const setCookie = response.headers.get('set-cookie')
  if (data?.accessToken) {
    assert.match(setCookie, /Secure; HttpOnly; SameSite=Strict/)
    assert.deepEqual(Object.keys(data), ['accessToken'])
  }
  return { status: response.status, data, access: data?.accessToken, cookie: setCookie?.split(';')[0] }
}

test('accounts, RBAC, session isolation, replay, expiry and throttling', async t => {
  const db = new PrismaService(config)
  const redis = new RedisService(config)
  const first = account()
  const second = account()
  const ids = []
  t.after(async () => {
    redis.onModuleDestroy()
    await db.session.deleteMany({ where: { userId: { in: ids } } })
    await db.user.deleteMany({ where: { id: { in: ids } } })
    await db.$disconnect()
  })
  const post = (path, body, status = 200) => request('/auth/' + path, status, { method: 'POST', body })
  const login = user => post('login', { email: user.email, password })
  const refresh = (cookie, status) => request('/auth/refresh', status, { method: 'POST', cookie })
  const me = (access, status = 200) => request('/users/me', status, { access })
  const docs = await request('/docs-json', 200)
  assert.ok(docs.data.paths['/auth/login'].post.responses['200'].content)
  assert.ok(docs.data.paths['/users/me'].get.responses['200'].content)
  await post('register', { ...first, role: 'ADMIN' }, 400)
  for (const user of [first, second]) {
    const { data } = await post('register', user, 201)
    ids.push(data.id)
    assert.equal(data.role, 'PLAYER')
    assert.ok(!('passwordHash' in data))
  }
  await post('register', { ...first, email: first.email.toUpperCase() }, 409)
  await post('login', { email: first.email, password: randomUUID() }, 401)
  await me(undefined, 401)
  const a = await login(first)
  const b = await login(second)
  await me(a.access + 'broken', 401)
  assert.equal((await me(a.access)).data.id, ids[0])
  const adminPath = '/users/' + ids[1]
  await request(adminPath, 403, a)
  await db.user.update({ where: { id: ids[0] }, data: { role: 'ORGANIZER' } })
  await request(adminPath, 403, a)
  await db.user.update({ where: { id: ids[0] }, data: { role: 'ADMIN' } })
  await request(adminPath, 200, a)
  const sessions = await request('/auth/sessions', 200, a)
  assert.equal(sessions.data.length, 1)
  const sessionId = sessions.data[0].id
  const stored = await db.refreshToken.findFirstOrThrow({ where: { sessionId } })
  assert.equal(stored.digest, createHash('sha256').update(a.cookie.split('=')[1]).digest('hex'))
  const remove = (auth, suffix = '') => request('/auth/sessions' + suffix, 204, { ...auth, method: 'DELETE' })
  await remove(b, '/' + sessionId)
  await me(a.access)
  await request('/auth/refresh', 403, { method: 'POST', cookie: a.cookie, csrf: false })
  const rotated = await refresh(a.cookie, 200)
  assert.notEqual(rotated.cookie, a.cookie)
  await refresh(a.cookie, 401)
  await me(rotated.access, 401)
  await refresh(rotated.cookie, 401)
  await me(b.access)
  const race = await login(first)
  const results = await Promise.all([refresh(race.cookie), refresh(race.cookie)])
  assert.deepEqual(results.map(r => r.status).sort(), [200, 401])
  await me(results.find(r => r.status === 200).access, 401)
  const other = await login(second)
  const own = await request('/auth/sessions', 200, b)
  await remove(b, '/' + own.data[0].id)
  await me(other.access, 401)
  await remove(b)
  await me(b.access, 401)
  const logout = await login(second)
  await request('/auth/logout', 204, { method: 'POST', access: logout.access })
  await refresh(logout.cookie, 401)
  const expired = await login(second)
  await db.session.updateMany({ where: { userId: ids[1] }, data: { expiresAt: new Date(0) } })
  await me(expired.access, 401)
  await refresh(expired.cookie, 401)
  await redis.onModuleInit()
  const email = account().email
  for (let i = 0; i < 10; i++) await post('login', { email }, 400)
  await post('login', { email }, 429)
  const key = 'zz:auth:email:' + createHash('sha256').update(email).digest('hex')
  const ttl = await redis.client.pttl(key)
  assert.ok(ttl > 50000 && ttl <= 60000)
  await redis.client.pexpire(key, 1)
  await new Promise(resolve => setTimeout(resolve, 20))
  await post('login', { email }, 400)
})
