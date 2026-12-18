import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseConfig } from './config'

const input = { DATABASE_URL: 'postgresql://db/app', REDIS_URL: 'redis://cache', JWT_SECRET: 'a'.repeat(64) }

test('parses a bounded port and excludes unrelated settings', () => {
  assert.deepEqual(parseConfig({ ...input, OTHER: 'unused' }), { ...input, PORT: 3000 })
  assert.equal(parseConfig({ ...input, PORT: '8080' }).PORT, 8080)
})

test('rejects missing settings, wrong protocols and invalid ports safely', () => {
  assert.throws(() => parseConfig({}), /DATABASE_URL, REDIS_URL/)
  assert.throws(() => parseConfig({ ...input, JWT_SECRET: 'short' }), /JWT_SECRET/)
  assert.throws(() => parseConfig({ ...input, REDIS_URL: 'https://private' }),
    { message: 'Invalid configuration: REDIS_URL' })
  for (const PORT of ['0', '65536', 'abc', '1.5']) {
    assert.throws(() => parseConfig({ ...input, PORT }), /PORT/)
  }
})
