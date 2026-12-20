import { io } from 'socket.io-client'
import { once } from 'node:events'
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

test('private leagues protect rosters and serialize invitation and membership changes',async t=>{
  const ids=[], sockets=[]
  t.after(async()=>{
    for(const socket of sockets) socket.disconnect()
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
  await request('/leagues',null,undefined,401)
  await request('/leagues',owner,{name:' '},400)
  await request('/leagues',owner,{name:'Club',ownerId:other.id},400)
  const league=await request('/leagues',owner,{name:' Club '})
  const path='/leagues/'+league.id
  assert.equal(league.name,'Club')
  assert.equal(league._count.members,1)
  assert.deepEqual(await request('/leagues',member),[])
  await request(path,member,undefined,404)
  await request(path+'/invite',other,{},404)
  const issue=async()=>({token:(await request(path+'/invite',owner,{})).token})
  const old=await issue()
  const current=await issue()
  await request('/leagues/join',member,old,404)
  const preview=await request('/leagues/preview',member,current)
  assert.deepEqual(Object.keys(preview).sort(),['name','owner'])
  assert.deepEqual(await request('/leagues',member),[])
  await Promise.all([1,2].map(()=>request('/leagues/join',member,current)))
  const details=await request(path,member)
  assert.equal(details.members.length,2)
  assert.ok(!/email|invite|password/.test(JSON.stringify(details)))
  assert.equal((await request(path+'?take=1',owner)).members.length,1)
  await request(path+'/invite',member,{},403)
  const remove=(user,target,status)=>request(path+'/members/'+target.id,user,undefined,status,'DELETE')
  await remove(member,owner,403)
  await remove(owner,owner,409)
  const board=(who=owner,category='BLITZ',status=200)=>request(path+'/standings/'+category,who,undefined,status)
  await board(null,'BLITZ',401)
  await board(other,'BLITZ',404)
  await board(owner,'invalid',400)
  const socketFor=async token=>{
    const socket=io('http://127.0.0.1:'+config.PORT,{auth:{token},transports:['websocket'],reconnection:false})
    sockets.push(socket)
    await once(socket,'connect',{signal:AbortSignal.timeout(5000)})
    return socket
  }
  const subscribe=s=>s.timeout(3000).emitWithAck('subscribe',{type:'league',id:league.id})
  const guest=await socketFor((await request('/realtime/ticket')).token)
  assert.equal((await subscribe(guest)).error,'SUBSCRIPTION_DENIED')
  assert.equal((await subscribe(await socketFor(other.token))).error,'SUBSCRIPTION_DENIED')
  const socket=await socketFor(owner.token)
  assert.ok((await subscribe(socket)).room)
  const notices=[]
  socket.on('changed',e=>notices.push(e.version))
  const memberSocket=await socketFor(member.token)
  assert.ok((await subscribe(memberSocket)).room)
  for(const u of [owner,member])await request('/chess/ladders/BLITZ/join',u,{})
  const submit=finishedAt=>request('/chess/reports',owner,{
    opponentId:member.id,color:'WHITE',outcome:'WIN',baseSeconds:300,incrementSeconds:0,finishedAt,
  })
  const confirm=g=>request('/chess/reports/'+g.id+'/confirm',member,{})
  await confirm(await submit(new Date(Date.now()-3600000).toISOString()))
  assert.ok((await board()).every(r=>r.rating===1500 && r.rank===1 && r.version===0))
  const game=await submit(new Date().toISOString())
  const second=await request('/leagues',owner,{name:'Second'})
  const secondPath='/leagues/'+second.id
  const secondInvite=await request(secondPath+'/invite',owner,{})
  await request('/leagues/join',member,{token:secondInvite.token})
  await Promise.all([confirm(game),confirm(game)])
  const revision=String((await db.league.findUnique({where:{id:league.id}})).version)
  for(let i=0;i<80&&!notices.includes(revision);i++)await sleep(100)
  assert.ok(notices.includes(revision))
  const initial={rating:1500,rd:500,volatility:0.09}
  const expected=rateGame(initial,initial,1,'BLITZ')
  const ranked=await board(member)
  assert.equal(ranked[0].rating,expected.white.rating)
  assert.equal(ranked[1].rating,expected.black.rating)
  assert.equal(ranked[1].rank,2)
  assert.ok((await board(owner,'RAPID')).every(r=>r.rating===1500))
  const secondBoard=()=>request(secondPath+'/standings/BLITZ',owner)
  assert.ok((await secondBoard()).every(r=>r.version===0))
  assert.equal(await db.leagueHistory.count({where:{reportId:game.id}}),2)
  const delayed=await submit(new Date().toISOString())
  await remove(member,member,200)
  await board(member,'BLITZ',404)
  assert.equal((await subscribe(memberSocket)).error,'SUBSCRIPTION_DENIED')
  assert.equal((await board()).length,1)
  await confirm(delayed)
  const gap=await submit(new Date().toISOString())
  await request('/leagues/join',member,current)
  await confirm(gap)
  assert.ok((await board()).every(r=>r.version===2))
  assert.ok((await secondBoard()).every(r=>r.version===2))
  assert.equal(await db.history.count({where:{userId:owner.id}}),4)
  assert.equal(await db.leagueHistory.count({where:{reportId:gap.id,leagueId:league.id}}),0)
  assert.equal(await db.leagueHistory.count({where:{reportId:delayed.id}}),4)
  await remove(owner,member,200)
  await request(path,member,undefined,404)
  await request('/leagues/join',member,current,404)
  const revoked=await issue()
  await request(path+'/invite',owner,undefined,200,'DELETE')
  await request('/leagues/join',member,revoked,404)
  const expired=await issue()
  const stored=await db.league.findUniqueOrThrow({where:{id:league.id}})
  assert.ok(stored.inviteHash && stored.inviteHash!==expired.token)
  await db.league.update({where:{id:league.id},data:{inviteExpiry:new Date(0)}})
  await request('/leagues/join',member,expired,404)
})
