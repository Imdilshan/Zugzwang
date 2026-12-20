import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'
import { RedisService } from '../dist/common/redis/redis.service.js'
import { rateGame } from '../dist/chess/domain/glicko.js'

const base = 'http://127.0.0.1:4318'
async function request(path, user, body, expected=body?201:200, method=body?'POST':'GET', headers={}) {
  const response = await fetch(base + path, {
    method, body: JSON.stringify(body),
    headers: { 'Content-Type':'application/json', 'X-CSRF':'1', ...headers,
      ...(user && {authorization:'Bearer '+user.accessToken}) },
  })
  const data = await response.json()
  assert.equal(response.status,expected,path+' '+data.code)
  return data
}

test('Lichess verification, participant checks, manual overlap and duplicate imports', async t=>{
  const config = runtimeConfig()
  // The provider and realtime fixtures need ten more auth requests from this IP.
  const redis = new RedisService(config)
  await redis.onModuleInit()
  try {
    const key = 'zz:auth:ip:127.0.0.1'
    if (Number(await redis.client.get(key)) > 50) await sleep(await redis.client.pttl(key) + 100)
  } finally {
    redis.onModuleDestroy()
  }
  const db = new PrismaService(config)
  const ids = []
  const child = spawn(process.execPath,['--import','./test/lichess.stub.mjs','dist/main.js'],{
    env:{...config,PORT:'4318',WEB_ORIGIN:'http://localhost:4173'},stdio:['ignore','ignore','inherit'],
  })
  t.after(async ()=>{
    child.kill('SIGKILL')
    const userId = {in:ids}
    const reports = await db.report.findMany({where:{reporterId:userId}})
    await db.outbox.deleteMany({where:{aggregate:{in:reports.map(r=>'report:'+r.id)}}})
    await db.history.deleteMany({where:{userId}})
    await db.report.deleteMany({where:{reporterId:userId}})
    await db.rating.deleteMany({where:{userId}})
    await db.pairDay.deleteMany({where:{pair:ids.slice(0,2).sort().join(':')}})
    await db.session.deleteMany({where:{userId}})
    await db.user.deleteMany({where:{id:userId}})
    await db.$disconnect()
  })
  for(let i=0;i<100;i++){
    if(await fetch(base+'/ready').then(r=>r.ok,()=>false)) break
    await sleep(100)
  }
  async function player() {
    const credentials = {email:randomUUID()+'@example.org',password:randomUUID()}
    const {id} = await request('/auth/register',null,{...credentials,handle:randomUUID().slice(0,8)})
    ids.push(id)
    return {id,...await request('/auth/login',null,credentials,200)}
  }
  const white=await player(), black=await player(), unrelated=await player()
  const link=async (user,name,expected=201)=>{
    const {url}=await request('/lichess/start',user,{})
    const params=new URL(url).searchParams
    assert.equal(params.get('code_challenge_method'),'S256')
    assert.ok(!params.has('code_verifier'))
    const code=name+'_'+Buffer.from(params.get('code_challenge'),'base64url').toString('hex')
    const body={code,state:params.get('state')}
    await request('/lichess/complete',user===white?black:white,body,400)
    const linked=await request('/lichess/complete',user,body,expected)
    if(expected===201) assert.deepEqual(linked,{lichessId:name})
    await request('/lichess/complete',user,body,400)
  }
  const ingest=(user,gameId,status)=>request('/lichess/import',user,{gameId},status)
  await ingest(white,'import01',409)
  await link(white,'white')
  await ingest(white,'import01',409)
  await link(black,'white',409)
  await link(black,'black')
  await link(unrelated,'third')
  await ingest(unrelated,'import01',403)
  await ingest(white,'import01',409)
  for(const player of [white,black]) await request('/chess/ladders/BLITZ/join',player,{})
  for(const id of ['casual00','variant0','playing0']) await ingest(white,id,422)
  await ingest(black,'fault000',502)
  const [a,b]=await Promise.all([ingest(white,'import01'),ingest(black,'import01')])
  assert.equal(a.id,b.id)
  assert.equal(a.status,'CONFIRMED')
  const initial={rating:1500,rd:500,volatility:0.09}
  const expected=rateGame(initial,initial,1,'BLITZ')
  const history=()=>request('/chess/ladders/BLITZ/'+white.id+'/history')
  assert.equal((await history())[0].after.rating,expected.white.rating)
  const manual=(minute,extra={},status)=>request('/chess/reports',black,{
    color:'BLACK',outcome:'LOSS',opponentId:white.id,baseSeconds:300,incrementSeconds:0,
    finishedAt:new Date(Date.UTC(2026,1,3,12,minute)).toISOString(),...extra,
  },status)
  await manual(1,{},409)
  const pending=await manual(2)
  assert.equal((await ingest(white,'import02')).id,pending.id)
  const confirmed=await manual(3,{link:'https://lichess.org/import03/black'})
  await request('/chess/reports/'+confirmed.id+'/confirm',white,{})
  assert.equal((await ingest(white,'import03')).id,confirmed.id)
  await manual(4,{outcome:'WIN'})
  await ingest(white,'import04',409)
  assert.equal((await history()).length,3)
})
