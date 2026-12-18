import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'
import { CONFIG, Config, ConfigModule } from './common/config/config'
import { AccessGuard } from './auth/access.guard'
import { AuthController } from './auth/auth.controller'
import { AuthService } from './auth/auth.service'
import { UsersController } from './users/users.controller'
import { PrismaService } from './common/prisma/prisma.service'
import { RedisModule } from './common/redis/redis.module'

@Module({
  imports: [
    ConfigModule,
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
  controllers: [AuthController, UsersController],
  providers: [PrismaService, AuthService, { provide: APP_GUARD, useClass: AccessGuard }],
})
export class AppModule {}
