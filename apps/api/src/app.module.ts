import { Seasons } from './leagues/seasons'
import { SeasonClock } from './jobs/season-clock'
import { Standings } from './leagues/standings'
import { LeaguesService } from './leagues/leagues.service'
import { LeaguesController } from './leagues/leagues.controller'
import { Operations } from './common/operations'
import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'
import { CONFIG, Config, ConfigModule } from './common/config/config'
import { AccessGuard } from './auth/access.guard'
import { AuthController } from './auth/auth.controller'
import { AuthService } from './auth/auth.service'
import { UsersController } from './users/users.controller'
import { PrismaModule } from './common/prisma/prisma.module'
import { ChessModule } from './chess/chess.module'
import { RedisModule } from './common/redis/redis.module'
import { Rooms, Tickets } from './realtime/rooms'
import { Delivery } from './jobs/delivery'

@Module({
  imports: [
    ConfigModule,
    PrismaModule,
    ChessModule,
    RedisModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [CONFIG],
      useFactory: (config: Config) => ({
        secret: Buffer.from(config.JWT_SECRET, 'hex'),
        signOptions: { algorithm: 'HS256', issuer: 'zugzwang', audience: 'zugzwang-api', expiresIn: '15m' },
        verifyOptions: { algorithms: ['HS256'], issuer: 'zugzwang', audience: 'zugzwang-api' },
      }),
    }),
  ],
  controllers: [LeaguesController, Operations, AuthController, UsersController, Tickets],
  providers: [SeasonClock, Seasons, Standings, LeaguesService, AuthService, AccessGuard, Rooms, Delivery, { provide: APP_GUARD, useExisting: AccessGuard }],
})
export class AppModule {}
