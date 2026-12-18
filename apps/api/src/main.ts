import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { AppModule } from './app.module'
import { CONFIG, Config } from './common/config/config'

async function bootstrap() {
  const app = await NestFactory.create(AppModule)
  app.enableShutdownHooks()
  await app.listen(app.get<Config>(CONFIG).PORT, '0.0.0.0')
}

void bootstrap()
