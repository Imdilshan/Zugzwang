import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { Decision, Permission } from '../generated/prisma/client'

const name = z.string().trim().min(1).max(100)
const instant = z.iso.datetime({ offset: true })
const label = z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{0,7}$/)
const uuid = z.uuid().toLowerCase()
const reason = z.string().trim().min(1).max(2000)

export class Setup extends createZodDto(z.strictObject({
  title: name,
  startAt: instant,
  durationMinutes: z.int().positive().max(2147483647).default(300),
  freezeMinutes: z.int().nonnegative().default(60),
  revealAt: instant.optional(),
  problems: z.array(z.strictObject({ label, statement: z.string().trim().min(1).max(50000) })).min(1).max(100),
}).refine(input => input.freezeMinutes <= input.durationMinutes &&
  new Set(input.problems.map(problem => problem.label)).size === input.problems.length)) {}

export class Staff extends createZodDto(z.strictObject({ userId: uuid, permission: z.enum(Permission) })) {}
export class Solo extends createZodDto(z.strictObject({ name })) {}
export class Roster extends createZodDto(z.strictObject({
  name, userIds: z.array(uuid).min(1).max(100).refine(ids => new Set(ids).size === ids.length),
})) {}
export class Submission extends createZodDto(z.strictObject({
  requestId: uuid, label, note: reason.optional(),
  link: z.url({ protocol: /^https?$/, hostname: /.+/ }).max(2048).optional(),
})) {}
export class Judgment extends createZodDto(z.strictObject({
  decision: z.enum(Decision), expectedRevision: z.int().nonnegative().max(2147483646),
})) {}
export class Page extends createZodDto(z.strictObject({
  skip: z.coerce.number().int().min(0).max(2147483647).default(0),
  take: z.coerce.number().int().min(1).max(100).default(25),
})) {}
