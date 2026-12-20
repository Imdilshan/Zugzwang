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
  const ids=[]
  t.after(async()=>{
    const userId={in:ids}
    await db.league.deleteMany({where:{ownerId:userId}})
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
  await remove(member,member,200)
  await request('/leagues/join',member,current)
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
