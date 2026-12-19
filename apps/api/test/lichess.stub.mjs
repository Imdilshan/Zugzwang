import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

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
    assert.match(token, /^Bearer test_/)
    return Response.json({ id:token.slice(12), email:'private@example.org' })
  }
  assert.match(path, /^\/game\/export\//)
  const id = path.split('/').at(-1)
  if (id==='fault000') return new Response(null,{status:503})
  return Response.json({
    id, variant:id==='variant0'?'atomic':'standard', rated:id!=='casual00',
    lastMoveAt:Date.UTC(2026,1,3,12,Number(id.at(-1)),23),
    clock:{initial:300,increment:0}, status:id==='playing0'?'started':'mate', winner:'white',
    players:{white:{user:{id:'white'}},black:{user:{id:'black'}}},
  })
}
