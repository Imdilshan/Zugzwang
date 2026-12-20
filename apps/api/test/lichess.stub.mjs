import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

let blackLinked = false
const start = Date.now() - 30000
const original = globalThis.fetch
globalThis.fetch = async (url, options) => {
  if (!String(url).startsWith('https://lichess.org/')) return original(url, options)
  const path = new URL(url).pathname
  if (path === '/api/token') {
    const body = options.body
    assert.equal(body.get('grant_type'), 'authorization_code')
    assert.equal(body.get('redirect_uri'), 'http://localhost:4173/lichess/callback')
    const [name, challenge] = body.get('code').split('_')
    assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('hex'), challenge)
    return Response.json({ access_token: 'test_' + name })
  }
  if (path === '/api/account') {
    const token = options.headers.Authorization
    if (token === 'Bearer test_black') blackLinked = true
    assert.match(token, /^Bearer test_/)
    return Response.json({ id:token.slice(12), email:'private@example.org' })
  }
  assert.match(path, /^\/api\/games\/user\//)
  const params = new URL(url).searchParams
  assert.equal(params.get('rated'),'true')
  assert.equal(params.get('sort'),'dateAsc')
  assert.equal(options.headers.Accept,'application/x-ndjson')
  const since = Number(params.get('since'))
  const until = Number(params.get('until'))
  if (path.endsWith('/white') && since < start - 86400000) {
    assert.ok(Math.abs(until - since - 30*86400000) < 60000)
  }
  const game = (n, opponent='visitor') => ({
    id:'import'+String(n).padStart(2,'0'), createdAt:start+n*1000,
    variant:'standard', rated:true, lastMoveAt:start+n*1000+100,
    clock:{initial:300,increment:0}, status:'mate', winner:n===2?'black':'white',
    players:{white:{user:{id:'white'},rating:1550},black:{user:{id:opponent},rating:1730,provisional:n===2}},
  })
  const rows = path.endsWith('/white') ? [
    ...Array.from({length:98},(_,i)=>({...game(0),id:'casual'+String(i).padStart(2,'0'),rated:false})),
    {...game(1),lastMoveAt:start+2500},game(2),{...game(3),status:'draw',winner:undefined},
    game(4),game(5),game(6),{...game(7),variant:'atomic'}, {...game(8),status:'started'},
    ...(blackLinked ? [game(9,'black'),game(10,'black'),game(11,'black')] : []),
  ] : path.endsWith('/visitor') ? [game(1),game(2),{...game(3),status:'draw',winner:undefined},game(4),game(5),game(6)] : []
  return new Response(rows.filter(row=>row.createdAt>=since && row.createdAt<=until)
    .slice(0,Number(params.get('max'))).map(row=>JSON.stringify(row)).join('\n'))
}
