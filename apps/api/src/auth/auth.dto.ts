import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'

const credentials = z.strictObject({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  password: z.string().min(15).max(128),
})

export class LoginDto extends createZodDto(credentials) {}
export class RegisterDto extends createZodDto(credentials.extend({
  handle: z.string().toLowerCase().regex(/^[a-z0-9_]{3,32}$/),
})) {}
