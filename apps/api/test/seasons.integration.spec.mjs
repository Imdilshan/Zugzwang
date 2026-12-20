import { setTimeout as sleep } from 'node:timers/promises'
import { rateGame } from '../dist/chess/domain/glicko.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'

const config = runtimeConfig()
const db = new PrismaService(config)

async function request(path, user, body, expected=body?201:200, method=body?'POST':'GET') {
  const response = await fetch('http://127.0.0.1:'+config.PORT+path,{
    method,body:JSON.stringify(body),headers:{'Content-Type':'application/json','X-CSRF':'1',
      ...(user && {authorization:'Bearer '+user.token})},
  })
  assert.equal(response.status,expected,path+' '+response.status)
  return response.json()
}

test('season eligibility, independent ratings, grace period and immutable shared championships',async t=>{
  const ids=[]
  t.after(async()=>{
    const userId={in:ids}
    const leagues=await db.league.findMany({where:{ownerId:userId}})
    const reports=await db.report.findMany({where:{reporterId:userId}})
    await db.outbox.deleteMany({where:{aggregate:{in:[...leagues.map(l=>'league:'+l.id),...reports.map(r=>'report:'+r.id)]}}})
    await db.league.deleteMany({where:{ownerId:userId}})
    await db.history.deleteMany({where:{userId}})
    await db.report.deleteMany({where:{reporterId:userId}})
    await db.rating.deleteMany({where:{userId}})
    await db.pairDay.deleteMany({where:{pair:ids.slice(0,2).sort().join(':')}})
    await db.session.deleteMany({where:{userId}})
    await db.user.deleteMany({where:{id:userId}})
    await db.$disconnect()
  })
  async function player(){
    const credentials={email:randomUUID()+'@example.org',password:randomUUID()}
    const {id}=await request('/auth/register',null,{...credentials,handle:randomUUID().slice(0,8)})
    ids.push(id)
    const login=await request('/auth/login',null,credentials,200)
    return {id,token:login.accessToken}
  }
  const owner=await player(), member=await player(), other=await player()
  const league=await request('/leagues',owner,{name:'Season club'})
  const path='/leagues/'+league.id
  const root=path+'/seasons'
  const invite=await request(path+'/invite',owner,{})
  await request('/leagues/join',member,{token:invite.token})
  const day=86400000
  const now=Date.now()
  const iso=ms=>new Date(ms).toISOString()
  const input={name:'Spring',endsAt:iso(now+day)}
  await request(root,member,input,403)
  await request(root,other,undefined,404)
  await request(root,owner,{...input,startsAt:iso(now-day)},400)
  await request(root,owner,{...input,endsAt:iso(now-day)},400)
  const season=await request(root,owner,input)
  assert.equal(Date.parse(season.deadline)-Date.parse(season.endsAt),day)
  await request(root,owner,input,409)
  const board=(category='BLITZ',who=member,status=200)=>request(root+'/'+season.id+'/standings/'+category,who,undefined,status)
  await board('BLITZ',other,404)
  assert.ok((await board()).every(p=>p.rating===1500 && p.games===0 && !p.champion))
  const second=await request('/leagues',owner,{name:'Other league'})
  await request('/leagues/'+second.id+'/seasons/'+season.id+'/standings/BLITZ',owner,undefined,404)

  // Move the fixture clock boundaries instead of sleeping through the playing and verification periods.
  const end=now-3600000
  const startsAt=new Date(now-6*day)
  await db.leagueMember.updateMany({where:{leagueId:league.id},data:{joinedAt:startsAt}})
  await db.season.update({where:{id:season.id},data:{startsAt,endsAt:new Date(end),deadline:new Date(end+day)}})
  const next=await request(root,owner,{name:'Summer',endsAt:iso(now+day)})
  await request('/leagues/join',other,{token:invite.token})
  for(const player of [owner,member]) await request('/chess/ladders/BLITZ/join',player,{})
  const play=async time=>{
    const report=await request('/chess/reports',owner,{opponentId:member.id,finishedAt:iso(time),
      baseSeconds:300,incrementSeconds:0,color:'WHITE',outcome:'WIN'})
    const confirm=()=>request('/chess/reports/'+report.id+'/confirm',member,{})
    await Promise.all([confirm(),confirm()])
  }
  await play(end)
  assert.equal((await board())[0].games,0)
  for(let i=0;i<10;i++) {
    await play(now-(5-Math.floor(i/5))*day+i*60000)
    if(i===0){
      const start={rating:1500,rd:500,volatility:0.09}
      assert.equal((await board())[0].rating,rateGame(start,start,1,'BLITZ').white.rating)
    }
  }
  const pending=await board()
  assert.equal(pending.length,2)
  assert.ok(pending.every(p=>p.games===10 && !p.champion))
  assert.ok((await request(root+'/'+next.id+'/standings/BLITZ',member)).every(p=>p.games===0 && p.rating===1500))
  assert.equal((await request(path+'/standings/BLITZ',owner))[0].version,11)
  await db.seasonRating.createMany({data:[
    ...[owner,member].map(u=>({seasonId:season.id,userId:u.id,category:'RAPID',rating:1630,games:10})),
    {seasonId:season.id,userId:owner.id,category:'BULLET',rating:1800,games:9},
    {seasonId:season.id,userId:member.id,category:'BULLET',rating:1400,games:10},
  ]})
  await request(path+'/members/'+member.id,member,undefined,200,'DELETE')
  const expired=now-day-60000
  await db.season.update({where:{id:season.id},data:{endsAt:new Date(expired),deadline:new Date(expired+day)}})
  await play(now-3*day)
  for(let i=0;i<100;i++){
    if((await db.season.findUnique({where:{id:season.id}})).finalizedAt)break
    await sleep(200)
  }
  const archive=await request(root+'?archived=true',owner)
  assert.equal(archive.length,1)
  assert.equal(archive[0].results.length,4)
  const final=await board('BLITZ',owner)
  assert.equal(final.length,2)
  assert.equal(final[0].games,10)
  assert.equal(final[0].champion,true)
  assert.equal(final[1].champion,false)
  assert.equal((await board('BULLET',owner))[1].champion,true)
  assert.ok((await board('RAPID',owner)).every(row=>row.champion))
  assert.ok((await board('CLASSICAL',owner)).every(row=>!row.champion))
  assert.equal(await db.seasonResult.count({where:{seasonId:season.id}}),10)
  await db.user.update({where:{id:member.id},data:{handle:randomUUID().slice(0,8)}})
  await play(now-2*day)
  assert.deepEqual(await board('BLITZ',owner),final)
  await board('BLITZ',member,404)
  assert.equal(await db.history.count({where:{userId:owner.id}}),13)
})
