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
  // The provider and realtime fixtures need twelve more auth requests from this IP.
  const redis = new RedisService(config)
  await redis.onModuleInit()
  try {
    const key = 'zz:auth:ip:127.0.0.1'
    if (Number(await redis.client.get(key)) > 48) await sleep(await redis.client.pttl(key) + 100)
  } finally {
    redis.onModuleDestroy()
  }
  const db = new PrismaService(config)
  const ids = []
  const child = spawn(process.execPath,['--import','./test/lichess.stub.mjs','dist/main.js'],{
    env:{...config,REDIS_URL:new URL('/12',config.REDIS_URL).href,PORT:'4318',WEB_ORIGIN:'http://localhost:4173'},stdio:['ignore','ignore','inherit'],
  })
  t.after(async ()=>{
    child.kill('SIGKILL')
    const userId = {in:ids}
    const reports = await db.report.findMany({where:{reporterId:userId}})
    await db.outbox.deleteMany({where:{aggregate:{in:reports.map(r=>'report:'+r.id)}}})
    await db.league.deleteMany({where:{ownerId:userId}})
    await db.history.deleteMany({where:{userId}})
    await db.report.deleteMany({where:{reporterId:userId}})
    await db.rating.deleteMany({where:{userId}})
    await db.pairDay.deleteMany({where:{pair:{in:[ids.slice(0,2).sort().join(':'),ids[0]+':lichess:visitor']}}})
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
  const waitForSync=async user=>{
    for(let i=0;i<100;i++){
      const state=await request('/lichess',user)
      if(state.syncedAt && !state.pending) return state
      await sleep(100)
    }
    assert.fail('Sync did not finish')
  }
  await request('/lichess/sync',white,{},409)
  await link(white,'white')
  const first=await waitForSync(white)
  assert.equal(first.syncSkipped,1)
  const mine=()=>request('/chess/reports',white)
  const history=()=>request('/chess/ladders/BLITZ/'+white.id+'/history')
  const external=await mine()
  assert.equal(external.length,5)
  assert.ok(external.every(game=>game.externalId==='visitor' && !game.opponentId && game.status==='CONFIRMED'))
  const initial={rating:1500,rd:500,volatility:0.09}
  const expected=rateGame(initial,{rating:1730,rd:500,volatility:0.09},0,'BLITZ')
  const changes=await history()
  assert.equal(changes.length,5)
  assert.equal(changes[0].link,'https://lichess.org/import02')
  assert.equal(changes[0].after.rating,expected.white.rating)
  assert.equal(external.find(g=>g.sourceId==='lichess:import01').externalRd,110)
  assert.equal(external.find(g=>g.sourceId==='lichess:import02').externalRd,500)
  assert.equal(await db.user.count({where:{lichessId:'visitor'}}),0)
  await link(black,'white',409)
  await link(black,'black')
  await link(unrelated,'third')
  await waitForSync(black)
  await waitForSync(unrelated)
  assert.deepEqual(await request('/chess/reports',unrelated),[])
  await request('/chess/ladders/BLITZ/join',black,{})
  const manual=async n=>request('/chess/reports',black,{
    color:'BLACK',outcome:n===11?'WIN':'LOSS',opponentId:white.id,baseSeconds:300,incrementSeconds:0,
    finishedAt:new Date(Date.now()-600000*n).toISOString(),link:'https://lichess.org/import'+String(n).padStart(2,'0'),
  })
  const league=await request('/leagues',white,{name:'Provider club'})
  const invite=await request('/leagues/'+league.id+'/invite',white,{})
  await request('/leagues/join',black,{token:invite.token})
  await db.leagueMember.updateMany({where:{leagueId:league.id},data:{joinedAt:new Date(Date.now()-120000)}})
  const end=Date.now()-1000
  const season=await db.season.create({data:{leagueId:league.id,name:'Import window',
    startsAt:new Date(Date.now()-120000),endsAt:new Date(end),deadline:new Date(end+86400000)}})
  const pending=await manual(9)
  const confirmed=await manual(10)
  await request('/chess/reports/'+confirmed.id+'/confirm',white,{})
  await manual(11)
  await request('/lichess/sync',white,{})
  const second=await waitForSync(white)
  assert.equal(second.syncSkipped,2)
  await request('/lichess/sync',white,{},429)
  const all=await mine()
  assert.equal(all.length,8)
  assert.equal(all.find(g=>g.id===pending.id).status,'CONFIRMED')
  assert.equal(all.find(g=>g.id===confirmed.id).sourceId,'lichess:import10')
  assert.equal((await history()).length,7)
  assert.equal((await request('/chess/ladders/BLITZ/'+black.id+'/history')).length,2)
  const leagueRows=await request('/leagues/'+league.id+'/standings/BLITZ',white)
  assert.ok(leagueRows.length===2 && leagueRows.every(r=>r.version===1))
  assert.equal(await db.leagueHistory.count({where:{reportId:pending.id}}),2)
  assert.equal(await db.seasonRating.count({where:{seasonId:season.id,games:1}}),2)
  const visitor=await player()
  await link(visitor,'visitor')
  const late=await waitForSync(visitor)
  assert.equal(late.syncSkipped,1)
  assert.equal((await request('/chess/reports',visitor)).length,5)
  assert.equal((await request('/chess/ladders/BLITZ/'+visitor.id+'/history')).length,5)
  assert.equal((await history()).length,7)
  await request('/lichess/import',white,{gameId:'import11'},404)
})
