import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { Queue } from 'bullmq'
import { io } from 'socket.io-client'
import { runtimeConfig } from '../dist/common/config/config.js'
import { PrismaService } from '../dist/common/prisma/prisma.service.js'
import { RedisService } from '../dist/common/redis/redis.module.js'

const config = runtimeConfig()
const url = 'http://127.0.0.1:' + config.PORT
async function request(path, user, data, expected = data ? 201 : 200) {
  const response = await fetch(url+path,{
    method:data?'POST':'GET',body:JSON.stringify(data),
    headers:{'Content-Type':'application/json','X-CSRF':'1',...(user && {Authorization:'Bearer '+user.accessToken})},
  })
  const body = await response.json()
  assert.equal(response.status,expected,path+' '+body.code)
  return body
}

async function until(check) {
  const deadline = Date.now()+18000
  while (Date.now()<deadline) {
    if (await check()) return
    await sleep(100)
  }
  assert.fail('Round transition timed out')
}

test('scheduled cuts, private sheets, live notifications, late results and duplicate delivery', async t=>{
  const db = new PrismaService(config)
  const redis = new RedisService(config)
  await redis.onModuleInit()
  const queue = new Queue('contest-clock',{connection:redis.client})
  const ids = []
  let id, socket
  t.after(async ()=>{
    socket?.disconnect()
    await queue.close()
    redis.onModuleDestroy()
    if (id) {
      await db.outbox.deleteMany({where:{aggregate:'elimination:'+id}})
      await db.roundSheet.deleteMany({where:{seriesId:id}})
      await db.entrant.deleteMany({where:{seriesId:id}})
      await db.elimination.delete({where:{id}})
    }
    await db.session.deleteMany({where:{userId:{in:ids}}})
    await db.user.deleteMany({where:{id:{in:ids}}})
    await db.$disconnect()
  })
  const counter='zz:auth:ip:127.0.0.1'
  if (Number(await redis.client.get(counter))>48) await sleep(await redis.client.pttl(counter)+100)
  async function account(organizer=false) {
    const credentials={email:randomUUID()+'@example.org',password:randomUUID()}
    const {id}=await request('/auth/register',null,{...credentials,handle:randomUUID().slice(0,8)})
    ids.push(id)
    if (organizer) await db.user.update({where:{id},data:{role:'ORGANIZER'}})
    return {id,...await request('/auth/login',null,credentials,200)}
  }
  const owner=await account(true), other=await account(true)
  const players=[await account(),await account(),await account()]
  const setup={title:'Survival',startAt:new Date(Date.now()+4500).toISOString(),roundMinutes:5}
  await request('/eliminations',players[0],setup,403)
  await request('/eliminations',owner,{...setup,cutPercent:0},400)
  id=(await request('/eliminations',owner,setup)).id
  const path='/eliminations/'+id
  const board=()=>request(path)
  const replay=()=>request(path+'/replay')
  const submit=(actor,round,results,status)=>request(path+'/rounds/'+round+'/results',actor,{results},status)
  const tick=async round=>{
    const jobs=await Promise.all([1,2].map(()=>queue.add('elimination',{id,version:round})))
    await until(async()=> (await Promise.all(jobs.map(job=>job.isCompleted()))).every(Boolean))
    await Promise.all(jobs.map(job=>job.remove()))
  }
  const due=()=>db.elimination.update({where:{id},data:{deadline:new Date(0)}})
  const {token}=await request('/realtime/ticket')
  socket=io(url,{auth:{token},transports:['websocket'],reconnection:false})
  const messages=[]
  socket.on('changed',event=>messages.push(event))
  const subscribe=()=>socket.timeout(5000).emitWithAck('subscribe',{type:'elimination',id})
  assert.equal((await subscribe()).snapshot.state,'SCHEDULED')
  await request(path+'/join',null,{},401)
  await request(path+'/join',owner,{},403)
  await Promise.all([...players,players[0]].map(user=>request(path+'/join',user,{})))
  assert.equal((await board()).players.length,3)
  await until(async()=> (await board()).state==='RUNNING')
  await request(path+'/join',other,{},409)
  const first=players.map((p,i)=>({userId:p.id,placement:i+1,kills:i===2?1:0}))
  await submit(other,1,first,403)
  await submit(owner,1,first.slice(1),409)
  await submit(owner,1,[first[0],first[1],{...first[2],placement:2}],409)
  await Promise.all([submit(owner,1,first),submit(owner,1,[...first].reverse())])
  assert.equal((await board()).last,null)
  assert.equal((await replay()).rounds.length,0)
  assert.ok(!JSON.stringify((await subscribe()).snapshot).includes('"kills"'))
  await tick(1)
  assert.equal((await board()).round,1)
  await due()
  await tick(1)
  const next=await board()
  assert.equal(next.round,2)
  assert.equal(next.last.rows[2].userId,players[2].id)
  await submit(owner,1,first)
  await submit(owner,1,first.map(row=>({...row,kills:3})),409)
  await due()
  await tick(1)
  assert.equal((await board()).round,2)
  await tick(2)
  assert.equal((await board()).state,'WAITING')
  await submit(owner,2,[first[0],{...first[2],placement:2}],409)
  const final=[first[0],{...first[1],kills:5}]
  await Promise.all([submit(owner,2,final),submit(owner,2,final)])
  const finished=await board()
  assert.equal(finished.state,'FINISHED')
  assert.equal(finished.winner.userId,players[1].id)
  await tick(2)
  assert.deepEqual(await board(),finished)
  const history=await replay()
  assert.deepEqual(history.survivors,[players[1].id])
  assert.equal(history.winnerId,finished.winner.userId)
  assert.deepEqual(history.rounds,[next.last,finished.last])
  assert.deepEqual(history,await replay())
  await until(()=>messages.some(m=>m.room==='elimination:'+id && m.version===String(finished.version)))
  assert.deepEqual((await subscribe()).snapshot,finished)
})
