import { useState } from 'react'
import { api, date, local, useData, useUpdates, type User } from '../../api'
import { Form, Pager, pages, Status } from '../../ui'
import { control } from './Ladders'

export function Report({category,opponent}:{category:string,opponent?:string}) {
  return <section className="compact"><h1>Report result</h1>
    <p>Choose an opponent from the <a href={'#ladders/'+category}>ladder</a> via their profile or enter their player ID.</p>
    <Form label="Send for confirmation" submit={async f=>{
      await api('/chess/reports',{...f,finishedAt:new Date(f.finishedAt).toISOString(),baseSeconds:+f.baseSeconds,
        incrementSeconds:+f.incrementSeconds,pgn:f.pgn||undefined,link:f.link||undefined})
      location.hash='games'
    }}>
      <label>Opponent ID<input name="opponentId" required defaultValue={opponent}/></label>
      <div className="pair"><label>Your color<select name="color"><option>WHITE</option><option>BLACK</option></select></label>
        <label>Your result<select name="outcome"><option>WIN</option><option>DRAW</option><option>LOSS</option></select></label></div>
      <div className="pair"><label>Base seconds<input name="baseSeconds" type="number" required min="0" defaultValue={control(category)[2]}/></label>
        <label>Increment seconds<input name="incrementSeconds" required type="number" min="0" defaultValue="0"/></label></div>
      <label>Finished locally<input type="datetime-local" name="finishedAt" required defaultValue={local()}/></label>
      <label>Game link (optional)<input type="url" name="link"/></label><label>PGN (optional)<textarea name="pgn"/></label>
    </Form></section>
}
type Game = {id:string,reporterId:string,opponentId:string|null,externalId?:string,externalRating?:number,externalRd?:number,reporter:{handle:string},opponent:{handle:string}|null,reporterWhite:boolean,
  outcome:string,status:string,finishedAt:string,expiresAt:string,category:string,baseSeconds:number,incrementSeconds:number,
  sourceId?:string,link?:string,pgn?:string,reason?:string,dispute?:string}

export function Games({admin,user}:{admin:boolean,user:User}) {
  const {version,reload}=useUpdates()
  const [skip,set]=useState(0)
  const {data,error}=useData<Game[]>(pages('/chess/reports'+(admin?'/disputes':''),skip),version)
  return <><div className="split"><h1>{admin?'Dispute queue':'My games'}</h1>
    {!admin && <a className="button" href="#report/BLITZ">Report result</a>}</div>
    {!admin && <a href="#account">Manage Lichess sync →</a>}
    {!data ? <Status error={error}/> : !data.length ? <section>No {admin?'disputes':'games'} to show.</section> :
    data.map(g=>{
      const path='/chess/reports/'+g.id+'/'
      const respond=g.opponentId===user.id && g.status==='PENDING'
      const resolve=admin && ![g.opponentId,g.reporterId].includes(user.id)
      return <section key={g.id}><div className="split"><h2>{g.reporter.handle} vs {g.opponent?.handle ?? g.externalId}</h2><code>{g.status}</code></div>
        <p>{g.category} · {g.baseSeconds}s + {g.incrementSeconds}s · {date(g.finishedAt)}</p>
        {g.sourceId?.startsWith('lichess:') && <strong>Verified via Lichess</strong>}
        {g.externalId && <p>Lichess opponent · {g.externalRating} · estimated RD {g.externalRd}</p>}
        <strong>{g.reporter.handle} reported {g.outcome} as {g.reporterWhite?'White':'Black'}</strong>
        {g.status==='PENDING' && <p>Expires {date(g.expiresAt)}</p>}
        {g.link && <a href={g.link} target="_blank" rel="noreferrer">Game link ↗</a>}
        {g.pgn && <details><summary>PGN</summary><pre>{g.pgn}</pre></details>}
        {g.dispute && <p>Dispute · {g.dispute}</p>}{g.reason && <p>Decision · {g.reason}</p>}
        {respond && <Form label="Confirm result" submit={async()=>{await api(path+'confirm',{});reload()}}/>}
        {(resolve||respond) && <Form secondary label={resolve?'Resolve':'Dispute'} submit={async f=>{
          await api(path+(resolve?'resolve':'dispute'),f);reload()
        }}>{resolve && <label>Decision<select name="decision"><option>VOID</option><option>APPROVE</option></select></label>}
          <label>Reason<input name="reason" required maxLength={1000}/></label></Form>}
      </section>
    })}
    <Pager skip={skip} set={set} count={data?.length??0}/></>
}
