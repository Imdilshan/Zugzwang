import { useState } from 'react'
import { api, date, useData, useUpdates, type User } from '../../api'
import { Form, Live, Pager, pages, Status } from '../../ui'
import './eliminations.css'

const path = '/eliminations'
type Series = {
  id:string, ownerId:string, title:string, startAt:string, state:string, round:number,
  roundMinutes:number, placementPoints:number[], killPoints:number, cutPercent:number,
}
type Player = { userId:string, handle:string, eliminatedIn:number|null }
type Round = { round:number, rows:{
  rank:number, userId:string, points:number, placement:number, kills:number, eliminated:boolean
}[] }
type Board = Series & {
  deadline:string|null, players:Player[], submitted:boolean, winner:Player|null, last:Round|null,
}

function Schedule() {
  return <section>
    <h2>Schedule elimination rounds</h2>
    <Form label="Open registration" submit={async f=>{
      if (!/^\d+(\s*,\s*\d+)*$/.test(f.points.trim())) throw new Error('Enter whole numbers separated by commas.')
      const series = await api<Series>(path,{
        title:f.title,startAt:new Date(f.startAt).toISOString(),roundMinutes:+f.duration,
        cutPercent:+f.cut,killPoints:+f.kill,placementPoints:f.points.split(',').map(Number),
      })
      location.hash='eliminations/'+series.id
    }}>
      <label>Title<input required name="title" maxLength={100}/></label>
      <div className="pair">
        <label>First round starts (local)<input type="datetime-local" name="startAt" required/></label>
        <label>Minutes per round<input type="number" name="duration" required min="1" max="1440"/></label>
        <label>Bottom percentage cut<input type="number" name="cut" required min="1" max="100" defaultValue="25"/></label>
        <label>Points per kill<input type="number" name="kill" required min="0" max="1000000" defaultValue="1"/></label>
      </div>
      <label>Placement points, starting with first place<input name="points" required defaultValue="10, 6, 5, 4, 3, 2, 1, 1"/></label>
      <p>Other places earn zero. Settings lock when you open registration. The organizer cannot play.</p>
    </Form>
  </section>
}

export function Eliminations({user}:{user?:User}) {
  const [skip,set] = useState(0)
  const {version} = useUpdates()
  const {data,error} = useData<(Series & {_count:{entrants:number}})[]>(pages(path,skip),version)
  return <>
    <div className="split"><h1>Eliminations</h1>
      {user?.role==='ORGANIZER' && <a className="button" href="#eliminations/new">＋ New series</a>}</div>
    <p>Earn points for placement and kills. Survive each cut to reach the next round.</p>
    {location.hash==='#eliminations/new' && user?.role==='ORGANIZER' && <Schedule/>}
    <section><h2>All series</h2>
      {!data ? <Status error={error}/> : !data.length ? <p>No series on this page.</p> :
        data.map(s=><article className="split" key={s.id}>
          <div><h3><a href={'#eliminations/'+s.id}>{s.title}</a></h3>
            <p>{date(s.startAt)} · {s._count.entrants} entered · {s.cutPercent}% cut</p></div>
          <code>{s.state} {s.round>0 && '· R'+s.round}</code>
        </article>)}
      <Pager count={data?.length??0} skip={skip} set={set}/>
    </section>
  </>
}

function Results({players,series,reload}:{players:Player[],series:Board,reload:()=>void}) {
  return <section><h2>Round {series.round} results</h2>
    <p>Use each place from 1 to {players.length} once. Results are final once submitted.</p>
    <Form label="Submit final results" submit={async fields=>{
      const results=players.map(({userId})=>({userId,placement:+fields['place'+userId],kills:+fields['kills'+userId]}))
      if(new Set(results.map(row=>row.placement)).size!==players.length) throw new Error('Each placement must be unique.')
      await api(path+'/'+series.id+'/rounds/'+series.round+'/results',{results})
      reload()
    }}>
      {players.map(p=><div key={p.userId} className="entrant">
        <strong>{p.handle}</strong>
        <label>Place<input type="number" required min="1" max={players.length} name={'place'+p.userId} aria-label={p.handle+' placement'}/></label>
        <label>Kills<input type="number" required min="0" max="1000000" name={'kills'+p.userId} aria-label={p.handle+' kills'}/></label>
      </div>)}
    </Form>
  </section>
}

function Standings({round,names}:{round:Round,names:Map<string,string>}) {
  return <div className="scroll" role="region" tabIndex={0} aria-label={'Round '+round.round+' standings'}>
    <table><thead><tr><th>Rank</th><th>Player</th><th>Place</th><th>Kills</th><th>Points</th><th>Result</th></tr></thead>
      <tbody>{round.rows.map((row,i)=><tr key={row.userId} className={row.eliminated && !round.rows[i-1]?.eliminated?'cut-line':''}>
        <td>{row.rank}</td><th scope="row">{names.get(row.userId)}</th><td>{row.placement}</td>
        <td>{row.kills}</td><td>{row.points}</td><td className={row.eliminated?'down':'up'}>{row.eliminated?'Eliminated':'Survived'}</td>
      </tr>)}</tbody></table>
  </div>
}

export function SeriesView({id,user}:{id:string,user?:User}) {
  const {version,live,reload}=useUpdates({type:'elimination',id})
  const [show,toggle]=useState(false)
  const root=path+'/'+id
  const {data:s,error}=useData<Board>(root,version)
  const replay=useData<{rounds:Round[]}>(show?root+'/replay':'',version)
  if(!s) return <Status error={error}/>
  const owner=user?.id===s.ownerId
  const active=s.players.filter(p=>p.eliminatedIn===null)
  const mine=s.players.find(p=>p.userId===user?.id)
  const names=new Map(s.players.map(p=>[p.userId,p.handle]))
  const cut=Math.max(0,Math.min(active.length-1,Math.ceil(active.length*s.cutPercent/100)))
  return <>
    <div className="split"><a href="#eliminations">← Eliminations</a><Live live={live}/></div>
    <h1>{s.title}</h1>
    <section className="survivors">
      <div className="split" role="status">
        <h2>{s.state==='FINISHED' ? s.winner ? 'Winner · '+s.winner.handle : 'Finished without entrants'
          : s.round ? 'Round '+s.round : 'Registration open'}</h2>
        <code>{active.length} / {s.players.length} remaining</code>
      </div>
      {!!s.players.length && <div className="field-strip" aria-hidden="true">{s.players.map((p,i)=>
        <span key={p.userId} className={i<active.length?'alive':''}/>)}</div>}
      {s.deadline && <p>{s.round?'Round closes':'Registration closes'} {date(s.deadline)}</p>}
      {s.state==='WAITING' && <strong>Waiting for the organizer to submit results.</strong>}
      {s.submitted && <p>Results submitted. Standings will appear when the round closes.</p>}
      {s.round>0 && cut>0 && <strong>Next cut · {cut} out, {active.length-cut} advance</strong>}
      {mine && <strong>{mine.eliminatedIn ? 'Eliminated in round '+mine.eliminatedIn : s.winner?'You won':'You are entered'}</strong>}
      {s.state==='SCHEDULED' && !owner && !mine && (user ?
        <Form label="Join series" submit={async()=>{await api(root+'/join',{});reload()}}/> :
        <a href="#login">Log in to join</a>)}
      <details><summary>Scoring · {s.cutPercent}% cut every {s.roundMinutes} min</summary>
        <p>Placement points in order: {s.placementPoints.join(', ')}. Other places earn zero. Each kill adds {s.killPoints}.</p>
        <p>Scores reset each round. Better placement wins ties. The cut rounds up and always leaves at least one survivor.</p>
      </details>
    </section>
    {owner && !s.submitted && ['WAITING','RUNNING'].includes(s.state) &&
      <Results key={s.round} players={active} series={s} reload={reload}/>}
    {s.last && <section><div className="split"><h2>Round {s.last.round} standings</h2>
      <button className="outline" onClick={()=>toggle(!show)}>{show?'Latest round':'Replay all rounds'}</button></div>
      {!show ? <Standings round={s.last} names={names}/> : !replay.data ? <Status error={replay.error}/> :
        replay.data.rounds.map(r=><article key={r.round}><h3>Round {r.round}</h3><Standings round={r} names={names}/></article>)}
    </section>}
    <section><h2>Roster</h2>
      {!s.players.length && <p>No entrants yet.</p>}
      {s.players.map(p=><div className="split" key={p.userId}><strong>{p.handle}</strong>
        <code>{p.eliminatedIn?'Out · R'+p.eliminatedIn:s.winner?'Winner':s.round?'Active':'Registered'}</code></div>)}
    </section>
  </>
}
