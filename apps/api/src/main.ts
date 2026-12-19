import 'reflect-metadata'
import { NestFactory } from '@nestjs/core'
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger'
import { cleanupOpenApiDoc, ZodValidationPipe } from 'nestjs-zod'
import { ErrorFilter, requestLog } from './common/http'
import { AppModule } from './app.module'
import { CONFIG, Config } from './common/config/config'

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true })
  app.enableShutdownHooks()
  app.use(requestLog)
  app.useGlobalFilters(new ErrorFilter())
  app.useGlobalPipes(new ZodValidationPipe())
  const options = new DocumentBuilder()
    .setTitle('Zugzwang API')
    .setVersion('1')
    .addBearerAuth()
    .addCookieAuth('__Host-refresh', undefined, '__Host-refresh')
    .build()
  const document = SwaggerModule.createDocument(app, options)
  SwaggerModule.setup('docs', app, cleanupOpenApiDoc(document))
  app.getHttpServer().keepAliveTimeout = 30000
  await app.listen(app.get<Config>(CONFIG).PORT, '0.0.0.0')
}

void bootstrap()
