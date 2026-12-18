import { Module } from '@nestjs/common'
import { z } from 'zod'

const schema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, hostname: /.+/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/, hostname: /.+/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
})

export const CONFIG = Symbol('CONFIG')
export type Config = Readonly<z.infer<typeof schema>>

export function parseConfig(input: unknown): Config {
  const result = schema.safeParse(input)
  if (!result.success) {
    const keys = result.error.issues.map(issue => issue.path.join('.'))
    throw new Error('Invalid configuration: ' + keys.join(', '))
  }
  return Object.freeze(result.data)
}

@Module({
  providers: [{ provide: CONFIG, useFactory: () => parseConfig(process.env) }],
  exports: [CONFIG],
})
export class ConfigModule {}
