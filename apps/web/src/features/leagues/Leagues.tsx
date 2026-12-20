import { Seasons } from './Seasons'
import { control, Tabs, type Player } from '../chess/Ladders'
import { useEffect, useState } from 'react'
import { api, date, now, useData, useUpdates, type User } from '../../api'
import { Form, Live, Pager, pages, Status } from '../../ui'

type League = {id:string,name:string,ownerId:string,_count:{members:number}}
type Details = League & {
  inviteExpiry?:string
  members:{userId:string,joinedAt:string,user:{handle:string}}[]
}
const openLeague=(id:string)=>{location.hash='leagues/'+id}

export function Leagues({user}:{user:User}) {
  const [skip,set]=useState(0)
  const {data,error}=useData<League[]>(pages('/leagues',skip))
  return <>
    <div className="hero"><span className="eyebrow">Private chess clubs</span>
      <h1>My leagues</h1><p>Bring your club, classmates or friends together.</p>
      <a className="button" href="#new-league">Create a league</a>
    </div>
    <section><h2>Your memberships</h2>
      {!data ? <Status error={error}/> : data.length===0 ? <p>{skip ? 'No more leagues.' : 'Create your first league or open an invitation link from a league owner.'}</p> :
        data.map(l=><div className="split problem" key={l.id}>
          <div><h3><a href={'#leagues/'+l.id}>{l.name}</a></h3>
            <p>{l.ownerId===user.id?'Owner':'Member'} · {l._count.members} {l._count.members===1?'player':'players'}</p></div>
          <a href={'#leagues/'+l.id}>View standings →</a>
        </div>)}
      <Pager skip={skip} set={set} count={data?.length??0}/>
    </section>
  </>
}

export function NewLeague() {
  return <section className="compact"><a href="#leagues">← My leagues</a>
    <h1>Create a private league</h1><p>You’ll be the owner. Only invited players can join and see the roster.</p>
    <Form label="Create league" submit={async ({name})=>{
      openLeague((await api<League>('/leagues',{name})).id)
    }}><label>League name<input name="name" required maxLength={80} placeholder="University Chess Club"/></label></Form>
  </section>
}

export function Invitation({token}:{token:string}) {
  const [league,set]=useState<{name:string,owner:string}>()
  const [error,fail]=useState('')
  useEffect(()=>{
    let active=true
    api<{name:string,owner:string}>('/leagues/preview',{token}).then(
      data=>{if(active)set(data)},e=>{if(active)fail(e.message)})
    return ()=>{active=false}
  },[token])
  return <section className="compact"><span className="eyebrow">League invitation</span>
    {!league ? <Status error={error}/> : <>
      <h1>{league.name}</h1><p>Hosted by {league.owner}. Members will see your handle and join date.</p>
      <Form label="Join league" submit={async ()=>{
        const {id}=await api<League>('/leagues/join',{token})
        location.replace('#leagues/'+id)
      }}/>
    </>}<a href="#leagues">Back to my leagues</a>
  </section>
}

function LeagueBoard({id,category,live,version,user}:{id:string,category:string,live:boolean,version:number,user:User}) {
  const [skip,set]=useState(0)
  const {data,error}=useData<Player[]>(pages('/leagues/'+id+'/standings/'+category,skip),version)
  return <>
    <Tabs prefix={'#leagues/'+id+'/'} category={category}/>
    <section className="ranking">
      <div className="split"><h2>{control(category)[0]} standings</h2><Live live={live}/></div>
      <p>Everyone starts at 1500. Only verified games played while both players belonged to this league count. Global ratings are separate.</p>
      {!data ? <Status error={error}/> : <>
        <div className="scroll"><table><thead><tr><th>Rank</th><th>Player</th><th>League rating</th><th>Games</th><th>Last update</th></tr></thead>
        <tbody>{data.map(p=><tr key={p.userId}>
          <td className={p.rank===1?'gold':''}>{p.rank}</td>
          <td>{p.handle}{p.userId===user.id?' (you)':''}</td>
          <td>{Math.round(p.rating)}{p.provisional && <abbr title="Provisional rating">?</abbr>}</td>
          <td>{p.version}</td><td>{p.ratedAt?date(p.ratedAt):'—'}</td>
        </tr>)}</tbody></table></div>
        <Pager skip={skip} set={set} count={data.length}/>
      </>}
    </section>
  </>
}

export function Roster({id,user,category}:{id:string,user:User,category:string}) {
  const {version,live,reload}=useUpdates({type:'league',id})
  const [skip,set]=useState(0)
  const [link,show]=useState('')
  const path='/leagues/'+id
  const {data,error}=useData<Details>(pages(path,skip),version)
  if(!data) return <><a href="#leagues">← My leagues</a><Status error={error}/></>
  const owner=data.ownerId===user.id
  const active=data.inviteExpiry && Date.parse(data.inviteExpiry)>now()
  const remove=async (target:string)=>{
    await api(path+'/members/'+target,undefined,'DELETE')
    if(target===user.id) location.hash='leagues'
    else {show('');reload()}
  }
  return <>
    <a href="#leagues">← My leagues</a>
    <div><span className="eyebrow">Private league</span><h1>{data.name}</h1></div>
    <Seasons path={path+'/seasons'} owner={owner} reload={reload} live={live} category={category} version={version}/>
    <h2>Lifetime standings</h2>
    <LeagueBoard id={id} category={category} version={version} live={live} user={user}/>
    <div className="columns"><section><h2>Members · {data._count.members}</h2>
      {data.members.map(m=><div className="split problem" key={m.userId}>
        <div><strong>{m.user.handle}{m.userId===user.id?' (you)':''}</strong>
          <small>{m.userId===data.ownerId?'Owner':'Member'} · Joined {date(m.joinedAt)}</small></div>
        {owner && m.userId!==user.id && <details><summary>Remove</summary>
          <p>Removing {m.user.handle} also revokes the current invite link.</p>
          <Form secondary label="Confirm removal" submit={()=>remove(m.userId)}/></details>}
      </div>)}
      <Pager skip={skip} set={set} count={data.members.length}/>
    </section>
    {owner ? <section><h2>Invite players</h2>
      <p>Anyone with the link can join for seven days. Creating a new link replaces the previous one.</p>
      {active && <p>Active until {date(data.inviteExpiry!)}</p>}
      {link && active && <>
        <label>Invitation link<input readOnly value={link} onFocus={e=>e.target.select()}/></label>
        <Form label="Copy link" submit={async ()=>{await navigator.clipboard.writeText(link);return 'Copied'}}/>
      </>}
      <Form secondary={Boolean(active)} label={active?'Replace invite link':'Create invite link'} submit={async ()=>{
        const result=await api<{token:string}>(path+'/invite',{})
        show(location.origin+location.pathname+'#invite/'+result.token)
        reload()
      }}/>
      {active && <Form secondary label="Revoke link" submit={async ()=>{
        await api(path+'/invite',undefined,'DELETE')
        show('');reload()
      }}/>}
    </section> : <section><h2>Your membership</h2>
      <details><summary>Leave league</summary><p>You’ll need a valid invitation to return.</p>
        <Form secondary label="Confirm leave" submit={()=>remove(user.id)}/></details>
    </section>}
    </div>
  </>
}
