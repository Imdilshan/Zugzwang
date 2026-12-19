import { Injectable } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import { RedisService } from './redis.service'
import { log } from '../http'

export const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

// Stage a complete generation off the read path, then swap both indexes together.
const swap = `
  local current = redis.call('HGET', KEYS[1], 'sequence')
  if current and tonumber(current) > tonumber(ARGV[1]) then return 0 end
  local size = tonumber(ARGV[3])
  if redis.call('ZCARD', KEYS[4]) ~= size or redis.call('HLEN', KEYS[5]) ~= size then
    return redis.error_reply('incomplete projection')
  end
  for i = 2, 3 do
    if size > 0 then
      redis.call('RENAME', KEYS[i+2], KEYS[i])
      redis.call('PERSIST', KEYS[i])
    else
      redis.call('DEL', KEYS[i])
    end
  end
  redis.call('HSET', KEYS[1], 'sequence', ARGV[1], 'stamp', ARGV[2], 'size', size)
  return 1
`
const read = `
  if redis.call('HGET', KEYS[1], 'stamp') ~= ARGV[1] then return nil end
  local size = tonumber(redis.call('HGET', KEYS[1], 'size'))
  if redis.call('ZCARD', KEYS[2]) ~= size or redis.call('HLEN', KEYS[3]) ~= size then return nil end
  local result = {}
  for _, member in ipairs(redis.call('ZRANGE', KEYS[2], ARGV[2], ARGV[3])) do
    table.insert(result, redis.call('HGET', KEYS[3], member))
  end
  return result
`

@Injectable()
export class Ranks {
  constructor(private redis: RedisService) {}

  private keys(room: string) {
    return ['meta', 'rank', 'rows'].map(key => 'zz:{' + room + '}:' + key)
  }

  async intact(room: string) {
    const [meta, rank, rows] = this.keys(room)
    const result = await this.redis.client.pipeline().hget(meta, 'size').zcard(rank).hlen(rows).exec()
    if (!result || result.some(([error]) => error) || result[0][1] === null) return false
    const size = Number(result[0][1])
    return size === result[1][1] && size === result[2][1]
  }

  async get<T>(room: string, stamp: string, skip = 0, end = -1): Promise<T[] | null> {
    if (this.redis.client.status !== 'ready') return null
    try {
      const result = await this.redis.client.eval(read, 3, ...this.keys(room), stamp, skip, end) as string[] | null
      return result?.map(value => JSON.parse(value)) ?? null
    } catch (error) {
      log.warn({ type: (error as Error).name }, 'Reading ranks from PostgreSQL')
      return null
    }
  }

  async replace(room: string, sequence: number, stamp: string, entries: { key: string, score: number, row: unknown }[]) {
    const keys = this.keys(room)
    const suffix = ':' + randomUUID()
    const sorted = keys[1] + suffix
    const rows = keys[2] + suffix
    const client = this.redis.client
    for (let i = 0; i < entries.length; i += 500) {
      const batch = entries.slice(i, i + 500)
      const result = await client.multi()
        .zadd(sorted, ...batch.flatMap(entry => [entry.score, entry.key]))
        .hset(rows, ...batch.flatMap(entry => [entry.key, JSON.stringify(entry.row)]))
        .expire(sorted, 120).expire(rows, 120).exec()
      if (!result || result.some(([error]) => error)) throw new Error('Rank staging failed')
    }
    return await client.eval(swap, 5, ...keys, sorted, rows, sequence, stamp, entries.length) === 1
  }
}
