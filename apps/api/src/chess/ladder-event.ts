import type { Category, Prisma } from '../generated/prisma/client'

export async function ladderEvent(tx: Prisma.TransactionClient, category: Category, payload: Prisma.InputJsonObject) {
  const aggregate = 'ladder:' + category
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${aggregate}))`
  const last = await tx.outbox.findFirst({ where: { aggregate }, orderBy: { version: 'desc' }, select: { version: true } })
  await tx.outbox.create({ data: { aggregate, version: (last?.version ?? 0) + 1, kind: 'ladder.changed', payload } })
}
