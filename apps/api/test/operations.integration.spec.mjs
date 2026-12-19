import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { io } from 'socket.io-client'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'
import { RedisService } from '../dist/common/redis/redis.module.js'

const config = runtimeConfig()
const base = 'http://127.0.0.1:' + config.PORT

test('redaction removes nested credentials, headers, errors and request bodies', () => {
  const line = execFileSync(process.execPath, ['-e', `
    const {log} = require('./dist/common/http.js')
    log.info({requestId:'kept', password:'secret', auth:{accessToken:'secret'},
      req:{body:{email:'secret'}, headers:{authorization:'secret'}},
      err:new Error('secret'), context:{session:{refreshToken:'secret'}}})
  `], { encoding:'utf8' })
  assert.equal(JSON.parse(line).requestId, 'kept')
  assert.ok(!line.includes('secret'))
})

test('probes, private metrics, bounded writes and account invalidation', async t => {
  const db = new PrismaService(config)
  const redis = new RedisService(config)
  const password = randomUUID()
  const handle = randomUUID().slice(0, 8)
  const email = handle + '@example.test'
  const path = '/chess/ladders/ULTRABULLET'
  let token
  async function call(route, expected, body) {
    const res = await fetch(base + route, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { 'X-CSRF':'1', 'Content-Type':'application/json',
        ...(token && { authorization:'Bearer ' + token }) },
    })
    assert.equal(res.status, expected, route)
    return res
  }
  assert.equal((await (await call('/health', 200)).json()).status, 'ok')
  assert.equal((await (await call('/ready', 200)).json()).status, 'ready')
  await call('/metrics', 401)
  const { id } = await (await call('/auth/register', 201, { email,handle,password })).json()
  t.after(async () => {
    redis.onModuleDestroy()
    await db.rating.deleteMany({where:{userId:id}})
    await db.session.deleteMany({where:{userId:id}})
    await db.user.delete({where:{id}})
    await db.$disconnect()
  })
  await redis.onModuleInit()
  token = (await (await call('/auth/login', 200, {email,password})).json()).accessToken
  await call('/metrics', 403)
  await call(path + '/join', 201, {})
  const visible = async () => (await (await call(path,200)).json()).some(row=>row.userId===id)
  const key = 'zz:{ladder:ULTRABULLET}:rows'
  for (let i=0; i<50 && !await redis.client.hexists(key,id); i++) await sleep(100)
  assert.equal(await redis.client.hexists(key,id),1)
  assert.ok(await visible())
  await db.user.update({where:{id},data:{disabledAt:new Date()}})
  assert.ok(!await visible())
  await db.user.update({where:{id},data:{disabledAt:null}})
  assert.ok(await visible())
  await db.rating.delete({where:{userId_category:{userId:id,category:'ULTRABULLET'}}})
  assert.ok(!await visible())
  for (let i=0; i<20; i++) await call('/chess/reports',400,{})
  await call('/chess/reports',429,{})
  const ttl = await redis.client.pttl('zz:auth:reports:' + id)
  assert.ok(ttl > 0 && ttl <= 60000)
  await db.user.update({where:{id},data:{role:'ADMIN'}})
  const metrics = await call('/metrics',200)
  assert.match(metrics.headers.get('content-type'),/^text\/plain/)
  const text = await metrics.text()
  assert.match(text,/zz_http_duration_seconds_bucket\{le="\+Inf"\}/)
  assert.match(text,/zz_http_requests_total\{status="429"\}/)
  for (const value of [email,handle,password,id,token]) assert.ok(!text.includes(value))
})

test('subscription rate limit counts malformed attempts too', async t => {
  const { token } = await (await fetch(base + '/realtime/ticket')).json()
  const socket = io(base, { auth:{token}, transports:['websocket'], reconnection:false })
  t.after(()=>socket.disconnect())
  for (let i=0; i<=60; i++) {
    const ack = await socket.timeout(3000).emitWithAck('subscribe', {})
    assert.equal(ack.error,i===60?'RATE_LIMITED':'INVALID_INPUT')
  }
})
