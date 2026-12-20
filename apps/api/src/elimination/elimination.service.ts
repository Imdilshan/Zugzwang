import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { isDeepStrictEqual } from 'node:util'
import { DomainError } from '../common/http'
import { PrismaService } from '../common/prisma/prisma.service'
import { Elimination, Prisma } from '../generated/prisma/client'
import { capacity, results, Schedule, Sheet } from './dto'
import { complete, replay, score } from './scoring'

type Tx = Prisma.TransactionClient
type Context = { tx: Tx, series: Elimination, now: Date }
const conflict = (message: string) => new DomainError(409,'ROUND_CONFLICT',message)

async function publish(tx: Tx, series: Elimination, kind: string, payload: Prisma.InputJsonObject = {}) {
  await tx.outbox.create({data:{
    aggregate:'elimination:' + series.id, version:series.version, kind:'elimination.' + kind,
    payload:{round:series.round,...payload},
  }})
}

async function change({tx,series}: Context, kind: string, data: Prisma.EliminationUpdateInput,
  payload?: Prisma.InputJsonObject) {
  const updated = await tx.elimination.update({
    where:{id:series.id},data:{...data,version:{increment:1}},
  })
  await publish(tx,updated,kind,payload)
  return updated
}

@Injectable()
export class EliminationService {
  constructor(private db: PrismaService) {}

  create(ownerId: string, input: Schedule) {
    return this.db.$transaction(async tx=>{
      const startAt = new Date(input.startAt)
      const [clock] = await tx.$queryRaw<{now: Date}[]>`SELECT clock_timestamp() AS now`
      if (startAt <= clock.now) throw conflict('Choose a future start time.')
      const series = await tx.elimination.create({data:{...input,ownerId,startAt,deadline:startAt,version:1}})
      await publish(tx,series,'scheduled')
      return series
    })
  }

  list(page: {skip:number,take:number}) {
    return this.db.elimination.findMany({
      ...page, orderBy:[{startAt:'desc'},{id:'asc'}], include:{_count:{select:{entrants:true}}},
    })
  }

  private locked<T>(id: string, action:(context:Context)=>Promise<T>) {
    return this.db.$transaction(async tx=>{
      const [series] = await tx.$queryRaw<Elimination[]>`SELECT * FROM "Elimination" WHERE id = ${id}::uuid FOR UPDATE`
      if (!series) throw new NotFoundException()
      const [{now}] = await tx.$queryRaw<{now: Date}[]>`SELECT clock_timestamp() AS now`
      return action({tx,series,now})
    })
  }

  join(id: string, userId: string) {
    return this.locked(id,async context=>{
      const {tx,series,now} = context
      if (userId === series.ownerId) throw new ForbiddenException()
      const key = {seriesId:id,userId}
      if (await tx.entrant.findUnique({where:{seriesId_userId:key}})) return key
      if (now >= series.startAt || series.state !== 'SCHEDULED') throw conflict('Registration is closed.')
      if (await tx.entrant.count({where:{seriesId:id}}) >= capacity) throw conflict('Registration is full.')
      await tx.entrant.create({data:key})
      await change(context,'joined',{}, {userId})
      return key
    })
  }

  submit(id: string, round: number, actor: string, input: Sheet) {
    return this.locked(id,async context=>{
      const {tx,series,now} = context
      if (series.ownerId !== actor) throw new ForbiddenException()
      const key = {seriesId:id,round}
      const sorted = [...input.results].sort((a,b)=>a.placement-b.placement)
      const existing = await tx.roundSheet.findUnique({where:{seriesId_round:key}})
      if (existing) {
        if (!isDeepStrictEqual(existing.results,sorted)) throw conflict('Results already submitted.')
        return key
      }
      if (!round || round !== series.round || !['RUNNING','WAITING'].includes(series.state)) {
        throw conflict('This round is not accepting results.')
      }
      const entrants = await tx.entrant.findMany({where:{seriesId:id,eliminatedIn:null}})
      if (!complete(entrants.map(row=>row.userId),sorted)) {
        throw conflict('Enter one unique placement for every remaining player.')
      }
      await tx.roundSheet.create({data:{...key,results:sorted,submittedAt:now}})
      if (series.state === 'WAITING' || (series.deadline && now >= series.deadline)) {
        await this.settle(context,sorted)
      } else {
        await change(context,'submitted',{})
      }
      return key
    })
  }

  tick(id: string, round: number) {
    return this.locked(id,async context=>{
      const {tx,series,now} = context
      if (series.round !== round || !series.deadline || now < series.deadline) return
      if (series.state === 'SCHEDULED') {
        const count = await tx.entrant.count({where:{seriesId:id}})
        if (count < 2) return change(context,'finished',{state:'FINISHED',deadline:null})
        const deadline = new Date(series.startAt.getTime()+series.roundMinutes*60000)
        const late = deadline <= now
        return change(context,'started',{state:late?'WAITING':'RUNNING',round:1,deadline:late?null:deadline})
      }
      if (series.state !== 'RUNNING') return
      const sheet = await tx.roundSheet.findUnique({where:{seriesId_round:{seriesId:id,round}}})
      if (!sheet) return change(context,'waiting',{state:'WAITING',deadline:null})
      return this.settle(context,results.parse(sheet.results))
    })
  }

  private async settle(context: Context, input: Sheet['results']) {
    const {tx,series,now} = context
    const {id:seriesId,round} = series
    const eliminated = score(series,input).filter(row=>row.eliminated).map(row=>row.userId)
    const changed = await tx.entrant.updateMany({
      where:{seriesId,eliminatedIn:null,userId:{in:eliminated}},data:{eliminatedIn:round},
    })
    if (changed.count !== eliminated.length) throw conflict('The active roster has changed.')
    await tx.roundSheet.update({where:{seriesId_round:{seriesId,round}},data:{closedAt:now}})
    const finished = input.length - eliminated.length === 1
    return change(context,finished?'finished':'advanced',finished
      ? {state:'FINISHED',deadline:null}
      : {round:round+1,deadline:new Date(now.getTime()+series.roundMinutes*60000),state:'RUNNING'},
    {closedRound:round,eliminated})
  }

  async board(id: string) {
    return this.db.$transaction(async tx=>{
      const series = await tx.elimination.findUnique({
        where:{id},include:{
          entrants:{orderBy:{userId:'asc'},include:{user:{select:{handle:true}}}},
          sheets:{orderBy:{round:'desc'},take:2},
        },
      })
      if (!series) throw new NotFoundException()
      const {entrants,sheets,...settings} = series
      const players = entrants.map(({userId,user,eliminatedIn})=>({userId,handle:user.handle,eliminatedIn}))
      const last = sheets.find(sheet=>sheet.closedAt)
      return {
        ...settings, players,submitted:sheets.some(sheet=>!sheet.closedAt),
        winner:series.state==='FINISHED'?players.find(p=>p.eliminatedIn===null)??null:null,
        last:last?{round:last.round,rows:score(settings,results.parse(last.results))}:null,
      }
    },{isolationLevel:'RepeatableRead'})
  }

  history(id: string) {
    return this.db.$transaction(async tx=>{
      const series = await tx.elimination.findUnique({
        where:{id},include:{
          entrants:{select:{userId:true},orderBy:{userId:'asc'}},
          sheets:{where:{closedAt:{not:null}},orderBy:{round:'asc'}},
        },
      })
      if (!series) throw new NotFoundException()
      const history = replay(series,series.entrants.map(row=>row.userId),
        series.sheets.map(sheet=>({round:sheet.round,results:results.parse(sheet.results)})))
      return {...history,winnerId:series.state==='FINISHED'?history.survivors[0]??null:null}
    },{isolationLevel:'RepeatableRead'})
  }
}
