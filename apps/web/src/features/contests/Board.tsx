import { useEffect, useState } from 'react'
import { date, now } from '../../api'

export type Contest = {id:string,title:string,startAt:string,endAt:string,freezeAt?:string,revealAt?:string,state:string}
export type Setup = Contest & {problems:{label:string,statement:string}[]}
type Cell = {label:string,attempts:number,pending:number,solvedMinute:number|null,firstSolve:boolean}
export type Standings = {labels:string[],rows:{id:string,name:string,rank:number,solved:number,penalty:number,problems:Cell[]}[],frozen?:boolean,freezeAt?:string,sequence?:number}

export function Clock({contest:c,reload}:{contest:Contest,reload:()=>void}) {
  const [time,tick]=useState(now)
  useEffect(()=>{
    const timer=setInterval(()=>tick(now()),1000)
    return ()=>clearInterval(timer)
  },[])
  const [label,target]=c.state==='SCHEDULED'?['Starts',c.startAt]:
    c.state==='RUNNING' && c.freezeAt ? ['Freezes',c.freezeAt]:
    ['RUNNING','FROZEN'].includes(c.state)?['Ends',c.endAt]:c.state==='ENDED'?['Reveals',c.revealAt]:[]
  const seconds=target ? Math.max(0,Math.ceil((Date.parse(target)-time)/1000)) : null
  useEffect(()=>{ if(seconds===0) reload() },[seconds])
  if(seconds===null) return null
  return <code>{label} in {[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':')}</code>
}

export function Board({data}:{data:Standings}) {
  return <section><h2>{data.sequence===undefined?'Scoreboard':'Replay · event '+data.sequence}</h2>
    {data.frozen && <div className="frozen" role="status">Frozen since {date(data.freezeAt!)}. Pending counts include hidden attempts until reveal.</div>}
    <div className="scroll" tabIndex={0} role="region" aria-label="Contest standings">
    <table className="board"><thead><tr><th>Team</th><th>Rank</th><th>Solved</th><th>Penalty</th>{data.labels.map(l=><th key={l}>{l}</th>)}</tr></thead>
    <tbody>{data.rows.map(row=><tr key={row.id}>
      <th scope="row">{row.name}</th><td className={row.rank===1?'gold':''}>{row.rank}</td><td>{row.solved}</td><td>{row.penalty}</td>
      {row.problems.map(p=><td key={p.label} className={p.firstSolve?'gold':p.solvedMinute!==null?'solved':p.attempts>p.pending?'attempted':''}>
        {p.firstSolve && <span aria-label="First solve" title="First solve">★ </span>}
        {p.solvedMinute!==null && <>✓ {p.solvedMinute}m</>}
        {p.attempts ? <small>{p.attempts} {p.attempts===1?'try':'tries'}</small>:'—'}
        {p.pending>0 && <small>{p.pending} pending</small>}
      </td>)}</tr>)}</tbody></table></div>
    {!data.rows.length && <p>No entrants yet.</p>}
  </section>
}
