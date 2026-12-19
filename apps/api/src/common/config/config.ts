import { Module } from '@nestjs/common'
import { z } from 'zod'

const schema = z.object({
  JWT_SECRET: z.string().regex(/^[a-fA-F0-9]{64}$/),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, hostname: /.+/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/, hostname: /.+/ }),
  WEB_ORIGIN: z.string().refine(value => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return url.origin === value && (url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))
  }).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
})

export const CONFIG = Symbol('CONFIG')
export const migrationUrl = () => process.env.DATABASE_URL
export type Config = Readonly<z.infer<typeof schema>>

export function parseConfig(input: unknown): Config {
  const result = schema.safeParse(input)
  if (!result.success) {
    const keys = result.error.issues.map(issue => issue.path.join('.'))
    throw new Error('Invalid configuration: ' + keys.join(', '))
  }
  return Object.freeze(result.data)
}

export const runtimeConfig = () => parseConfig(process.env)

@Module({
  providers: [{ provide: CONFIG, useFactory: runtimeConfig }],
  exports: [CONFIG],
})
export class ConfigModule {}
