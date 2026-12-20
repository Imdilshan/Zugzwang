import { Injectable } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { RedisService } from '../../common/redis/redis.module'
import { DomainError } from '../../common/http'

const lock = 'zz:lichess:request'
const cooldown = 'zz:lichess:cooldown'
const release = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end"
const busy = () => new DomainError(503, 'LICHESS_BUSY', 'Lichess is busy. Try again in a minute.')
export const unavailable = () => new DomainError(502, 'LICHESS_UNAVAILABLE', 'Could not verify the Lichess response.')

@Injectable()
export class LichessClient {
  constructor(private redis: RedisService) {}

  async games(id: string, since: number, until: number, max: number) {
    const params = new URLSearchParams({
      since: String(since), until: String(until), max: String(max), rated: 'true', moves: 'false',
      ongoing: 'true', sort: 'dateAsc', clocks: 'false', evals: 'false', opening: 'false',
    })
    return this.request('/api/games/user/' + encodeURIComponent(id) + '?' + params, undefined, undefined, true)
  }

  async request(path: string, body?: URLSearchParams, token?: string, stream = false): Promise<unknown> {
    const redis = this.redis.client
    const lease = randomUUID()
    const deadline = Date.now() + 5000
    while (!await redis.set(lock, lease, 'PX', 15000, 'NX')) {
      if (Date.now() >= deadline) throw busy()
      await wait(100)
    }
    try {
      if (await redis.exists(cooldown)) throw busy()
      const res = await fetch('https://lichess.org' + path, {
        method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(10000),
        headers: { Accept: stream ? 'application/x-ndjson' : 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      }).catch(() => { throw unavailable() })
      if (res.status === 429) {
        await redis.set(cooldown, '1', 'EX', 60)
        throw busy()
      }
      if (res.status === 404) throw new DomainError(404, 'GAME_NOT_FOUND', 'Lichess game not found.')
      if (!res.ok) throw unavailable()
      if (stream) {
        try {
          const data = await res.text()
          if (data.length > 4_000_000) throw unavailable()
          return data.split('\n').filter(line => line.trim()).map(line => JSON.parse(line) as unknown)
        } catch { throw unavailable() }
      }
      return await res.json().catch(() => { throw unavailable() })
    } finally {
      await redis.eval(release, 1, lock, lease)
    }
  }
}
