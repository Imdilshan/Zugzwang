import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { Role } from '../generated/prisma/client'

const account = z.object({
  id: z.uuid(),
  email: z.email(),
  handle: z.string(),
  role: z.enum(Role),
})

export class AccountResponse extends createZodDto(account) {}
export class ProfileResponse extends createZodDto(account.extend({ createdAt: z.iso.datetime() })) {}
export class AccessResponse extends createZodDto(z.object({ accessToken: z.string() })) {}
export class SessionResponse extends createZodDto(z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
})) {}
export class ErrorResponse extends createZodDto(z.object({
  status: z.number().int(),
  code: z.string(),
  message: z.string(),
  requestId: z.uuid(),
})) {}
