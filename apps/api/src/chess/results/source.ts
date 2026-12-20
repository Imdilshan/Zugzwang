import { Injectable } from '@nestjs/common'
import { createZodDto } from 'nestjs-zod'
import { z } from 'zod'
import { DomainError } from '../../common/http'
import { categoryFor } from '../domain/glicko'

const clock = z.number().int().min(0).max(2147483647)
const manual = z.strictObject({
  opponentId: z.uuid().toLowerCase(),
  color: z.enum(['WHITE', 'BLACK']),
  outcome: z.enum(['WIN', 'DRAW', 'LOSS']),
  baseSeconds: clock,
  incrementSeconds: clock,
  finishedAt: z.iso.datetime({ offset: true }),
  pgn: z.string().trim().min(1).max(50000).optional(),
  link: z.url({ protocol: /^https?$/, hostname: /.+/ }).max(2048).optional(),
}).refine(input => input.baseSeconds + input.incrementSeconds > 0)

export class ReportDto extends createZodDto(manual) {}
export class DisputeDto extends createZodDto(z.strictObject({
  reason: z.string().trim().min(1).max(1000),
})) {}
export class DecisionDto extends createZodDto(z.strictObject({
  decision: z.enum(['APPROVE', 'VOID']),
  reason: z.string().trim().min(1).max(1000),
})) {}

type Game = Omit<ReportDto, 'finishedAt' | 'color' | 'opponentId'> & {
  finishedAt: Date
  reporterId: string
  reporterWhite: boolean
  opponentId: string | null
  externalId?: string
  externalRating?: number
  externalRd?: number
  sourceId?: string
}

export interface ResultSource<Input> {
  normalize(actor: string, input: Input): Promise<Game>
}

@Injectable()
export class ManualSource implements ResultSource<ReportDto> {
  async normalize(actor: string, { color, finishedAt, ...game }: ReportDto) {
    return { ...game, reporterId: actor, reporterWhite: color === 'WHITE', finishedAt: new Date(finishedAt) }
  }
}

export async function normalize<Input>(source: ResultSource<Input>, actor: string, input: Input) {
  const game = await source.normalize(actor, input)
  if (game.reporterId === game.opponentId) throw new DomainError(400, 'SELF_PLAY', 'Choose another player.')
  if (!Number.isFinite(game.finishedAt.getTime()) || game.finishedAt.getTime() > Date.now()) {
    throw new DomainError(400, 'INVALID_FINISH', 'Game finish time must be in the past.')
  }
  return { ...game, category: categoryFor(game.baseSeconds, game.incrementSeconds) }
}
