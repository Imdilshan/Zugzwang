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
import { fingerprint } from '../common/redis/ranks'
import { log } from '../common/http'
import { Ladders } from '../chess/ladders'
import { EliminationService } from '../elimination/elimination.service'
import { ScoreboardService } from '../scoreboard/scoreboard.service'

const subscription = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('ladder'), category: z.enum(Category) }),
  z.strictObject({type:z.literal('elimination'),id:z.uuid().toLowerCase()}),
  z.strictObject({ type: z.literal('contest'), id: z.uuid().toLowerCase(), live: z.boolean().default(false) }),
])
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
    private boards: ScoreboardService,
    private eliminations: EliminationService,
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
    this.io.on('staff-change', (room, version) => void this.notifyStaff(room, version))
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
      const room = target.type === 'ladder' ? 'ladder:' + target.category
        : target.type === 'elimination' ? 'elimination:' + target.id : this.boards.room(target.id, target.live)
      if (socket.data.busy || (!socket.rooms.has(room) && socket.rooms.size > 20)) {
        return reply({ error: 'SUBSCRIPTION_LIMIT' })
      }
      socket.data.busy = true
      try {
        await this.identity(socket)
        if (target.type === 'contest' && target.live && !socket.data.actor) return reply({ error: 'FORBIDDEN' })
        if (target.type === 'contest' && target.live) await this.boards.authorize(target.id, socket.data.actor)
        await socket.join(room)
        if (target.type === 'ladder') {
          const { version, rows } = await this.ladders.snapshot(target.category)
          reply({ room, version: String(version), snapshot: { version, rows } })
        } else if (target.type === 'elimination') {
          const snapshot = await this.eliminations.board(target.id)
          reply({ room,version:String(snapshot.version),snapshot })
        } else {
          const snapshot = await this.boards.board(target.id, target.live ? socket.data.actor : undefined)
          reply({ room, version: fingerprint(snapshot), snapshot })
        }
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

  private async notifyStaff(room: string, version: string) {
    const id = room.split(':')[1]
    const members = this.io.sockets.adapter.rooms.get(room)
    if (!members) return
    for (const member of members) {
      const socket = this.io.sockets.sockets.get(member)
      if (!socket?.data.actor) continue
      try {
        await this.identity(socket)
        await this.boards.authorize(id, socket.data.actor)
        if (socket.rooms.has(room)) socket.emit('changed', { room, version })
      } catch {
        socket.disconnect(true)
      }
    }
  }

  async changed(room: string, version: string) {
    if (room.endsWith(':live')) {
      this.io.serverSideEmit('staff-change', room, version)
      await this.notifyStaff(room, version)
    } else {
      this.io.to(room).emit('changed', { room, version })
    }
  }

  async onModuleDestroy() {
    clearInterval(this.timer)
    await this.io.close()
    this.subscriber.disconnect()
  }
}
