import { useState } from 'react'
import { api, date, now, useData } from '../../api'
import { Form, Live, Pager, pages, Status } from '../../ui'
import { control } from '../chess/Ladders'

type Season = {
  id:string, name:string, startsAt:string, endsAt:string, deadline:string, finalizedAt:string|null,
  results:{category:string,handle:string}[]
}
type Row = {userId:string,handle:string,rank:number,games:number,rating:number,provisional:boolean,champion:boolean}
type Props = {path:string,category:string,version:number,live:boolean}

function SeasonBoard({path,category,version,live,season}:{season:Season}&Props) {
  const [selected,choose]=useState(category)
  const [skip,set]=useState(0)
  const {data,error}=useData<Row[]>(pages(path+'/'+season.id+'/standings/'+selected,skip),version)
  return <div className="problem">
    <div className="split">
      <label>Time control<select value={selected} onChange={e=>{choose(e.target.value);set(0)}}>
        {['ULTRABULLET','BULLET','BLITZ','RAPID','CLASSICAL'].map(c=>
          <option key={c} value={c}>{control(c)[0]}</option>)}
      </select></label>
      {season.finalizedAt ? <strong>Final standings</strong> : <Live live={live}/>}
    </div>
    {!data ? <Status error={error}/> : <>
      <div className="scroll"><table>
        <thead><tr><th>Rank</th><th>Player</th><th>Season rating</th><th>Games</th><th>Title eligibility</th></tr></thead>
        <tbody>{data.map(row=><tr key={row.userId}>
          <td>{row.rank}</td><td>{row.handle}</td>
          <td>{Math.round(row.rating)}{row.provisional && <abbr title="Provisional rating">?</abbr>}</td>
          <td>{row.games}</td>
          <td>{row.champion ? <strong className="gold">♛ Champion</strong> : row.games>=10 ? 'Qualified' :
            season.finalizedAt ? 'Under 10 games' : (10-row.games)+' to qualify'}</td>
        </tr>)}</tbody>
      </table></div>
      <Pager skip={skip} set={set} count={data.length}/>
    </>}
  </div>
}

function SeasonCard({season,...props}:{season:Season}&Props) {
  const [open,toggle]=useState(false)
  const current=now()
  const future=current<Date.parse(season.startsAt)
  const state=season.finalizedAt?'Final':future?'Scheduled':current<Date.parse(season.endsAt)?'In play':
    current<Date.parse(season.deadline)?'Verifying results':'Finalizing'
  return <div className="problem">
    <div className="split"><h3>{season.name}</h3><strong>{state}</strong></div>
    <p>{date(season.startsAt)} – {date(season.endsAt)}</p>
    {season.finalizedAt ? season.results.length ? <div className="row">
      {season.results.map(r=><strong className="gold" key={r.category+r.handle}>
        ♛ {control(r.category)[0]} · {r.handle}
      </strong>)}
    </div> : <p>No player reached 10 games in a time control.</p> :
      <p>Verification deadline · {date(season.deadline)}</p>}
    {!future && <button className="outline" aria-expanded={open} onClick={()=>toggle(!open)}>
      {open?'Hide standings':'View standings'}
    </button>}
    {open && <SeasonBoard {...props} season={season}/>}
  </div>
}

function SeasonList({archive=false,...props}:Props & {archive?:boolean}) {
  const [skip,set]=useState(0)
  const {data,error}=useData<Season[]>(pages(props.path+'?archived='+archive,skip),props.version)
  if(!data) return <Status error={error}/>
  return <>
    {data.map(s=><SeasonCard key={s.id} season={s} {...props}/>)}
    {!data.length && <p>{skip?'No more seasons.':archive?'No completed seasons yet.':'No current or scheduled seasons.'}</p>}
    <Pager skip={skip} set={set} count={data.length}/>
  </>
}

export function Seasons({owner,reload,...props}:Props & {owner:boolean,reload:()=>void}) {
  return <section>
    <h2>Seasons</h2>
    <p>Start at 1500 in every time control. Play 10 verified games in one time control to qualify for its title.
      The highest eligible rating wins. Exact ties share the title.</p>
    {owner && <details><summary>Schedule a season</summary>
      <Form label="Create season" reset submit={async ({name,start,end})=>{
        await api(props.path,{name,startsAt:start?new Date(start).toISOString():undefined,endsAt:new Date(end).toISOString()})
        reload()
        return 'Season created.'
      }}>
        <label>Season name<input name="name" required maxLength={80} placeholder="Spring championship"/></label>
        <label>Start in local time (leave blank to start now)<input type="datetime-local" name="start"/></label>
        <label>End in local time<input type="datetime-local" name="end" required/></label>
        <p>Playing dates cannot overlap. Results have 24 hours after the end to be verified. Dates are fixed once created.</p>
      </Form>
    </details>}
    <SeasonList {...props}/>
    <h2>Past champions and archives</h2>
    <SeasonList {...props} archive/>
  </section>
}
