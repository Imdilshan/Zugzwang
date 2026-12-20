import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { defaults } from './scoring'

export const capacity = 512
const points = z.int().min(0).max(1000000)
export class Schedule extends createZodDto(z.strictObject({
  title: z.string().trim().min(1).max(100),
  startAt: z.iso.datetime({offset:true}),
  roundMinutes: z.int().min(1).max(1440),
  placementPoints: z.array(points).min(1).max(capacity).default(defaults.placementPoints),
  killPoints: points.default(defaults.killPoints),
  cutPercent: z.int().min(1).max(100).default(defaults.cutPercent),
})) {}

export const results = z.array(z.strictObject({
  userId: z.uuid().toLowerCase(), placement: z.int().min(1).max(capacity), kills: points,
})).min(2).max(capacity)
export class Sheet extends createZodDto(z.strictObject({ results })) {}
