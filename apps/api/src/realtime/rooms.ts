import { Controller, Get, Injectable, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { HttpAdapterHost } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import { createAdapter } from '@socket.io/redis-adapter'
import { Server, Socket } from 'socket.io'
import type Redis from 'ioredis'
import { z } from 'zod'
import { AccessGuard, Public } from '../auth/access.guard'
import { Category } from '../generated/prisma/client'
import { RedisService } from '../common/redis/redis.module'
import { log } from '../common/http'
import { Ladders } from '../chess/ladders'

const subscription = z.strictObject({ type: z.literal('ladder'), category: z.enum(Category) })
const credentials = z.strictObject({ token: z.string().min(1).max(4096) })
const guest = z.object({ scope: z.literal('spectator'), exp: z.number() })

@Controller('realtime')
export class Tickets {
  constructor(private jwt: JwtService) {}

  @Public()
  @Get('ticket')
  ticket() {
    return { token: this.jwt.sign({ scope: 'spectator' }, { expiresIn: '10m' }) }
  }
}

@Injectable()
export class Rooms implements OnApplicationBootstrap, OnModuleDestroy {
  private io!: Server
  private subscriber!: Redis
  private timer?: NodeJS.Timeout

  constructor(
    private http: HttpAdapterHost,
    private redis: RedisService,
    private auth: AccessGuard,
    private jwt: JwtService,
    private ladders: Ladders,
  ) {}

  async onApplicationBootstrap() {
    this.subscriber = this.redis.client.duplicate({ lazyConnect: true })
    this.subscriber.on('error', error => log.error({ type: error.name }, 'Room subscription failed'))
    await this.subscriber.connect()
    this.io = new Server(this.http.httpAdapter.getHttpServer(), {
      transports: ['websocket'], maxHttpBufferSize: 8192,
      adapter: createAdapter(this.redis.client, this.subscriber),
      allowRequest(req, done) {
        const origin = req.headers.origin
        done(null, !origin || URL.canParse(origin) && new URL(origin).host === req.headers.host)
      },
    })
    this.io.use((socket, next) => {
      this.identity(socket).then(() => next(), () => next(new Error('UNAUTHORIZED')))
    })
    this.io.on('connection', socket => this.connect(socket))
    this.timer = setInterval(() => {
      for (const socket of this.io.sockets.sockets.values()) {
        if (socket.data.actor) void this.identity(socket).catch(() => socket.disconnect(true))
      }
    }, 10000)
  }

  private async identity(socket: Socket) {
    const { token } = credentials.parse(socket.handshake.auth)
    const ticket = guest.safeParse(this.jwt.decode(token))
    if (ticket.success) {
      const verified = guest.parse(await this.jwt.verifyAsync(token))
      socket.data.exp = verified.exp
    } else {
      const user = await this.auth.authenticate(token)
      socket.data.actor = user.sub
      socket.data.exp = user.exp
    }
  }

  private connect(socket: Socket) {
    const expiry = setTimeout(() => socket.disconnect(true), socket.data.exp * 1000 - Date.now())
    socket.once('disconnect', () => clearTimeout(expiry))
    let windowStart = Date.now()
    let subscriptions = 0
    socket.on('subscribe', async (input, reply) => {
      if (typeof reply !== 'function') return
      if (Date.now() - windowStart >= 60000) {
        windowStart = Date.now()
        subscriptions = 0
      }
      if (++subscriptions > 60) return reply({ error: 'RATE_LIMITED' })
      const parsed = subscription.safeParse(input)
      if (!parsed.success) return reply({ error: 'INVALID_INPUT' })
      const target = parsed.data
      const room = 'ladder:' + target.category
      if (socket.data.busy || (!socket.rooms.has(room) && socket.rooms.size > 20)) {
        return reply({ error: 'SUBSCRIPTION_LIMIT' })
      }
      socket.data.busy = true
      try {
        await this.identity(socket)
        await socket.join(room)
        const { version, rows } = await this.ladders.snapshot(target.category)
        reply({ room, version: String(version), snapshot: { version, rows } })
      } catch {
        await socket.leave(room)
        reply({ error: 'SUBSCRIPTION_DENIED' })
      } finally {
        socket.data.busy = false
      }
    })
    socket.on('unsubscribe', room => {
      if (typeof room === 'string' && room !== socket.id && socket.rooms.has(room)) void socket.leave(room)
    })
  }

  changed(room: string, version: string) {
    this.io.to(room).emit('changed', { room, version })
  }

  async onModuleDestroy() {
    clearInterval(this.timer)
    await this.io.close()
    this.subscriber.disconnect()
  }
}
