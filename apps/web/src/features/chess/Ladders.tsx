import { useState } from 'react'
import { api, date, useData, useUpdates, type User } from '../../api'
import { Form, Live, Pager, pages, Status } from '../../ui'

const controls = [
  ['UltraBullet','Under 30 sec',15,'M13 2 4 13h6l-1 9 11-13h-7z M2 7l4-5 M18 22l4-5'],
  ['Bullet','30 sec – <3 min',60,'M4 14 14 4q4-3 7-1 1 4-1 7L10 20z M7 11l6 6 M2 22l4-4'],
  ['Blitz','3 – <8 min',300,'M14 2 4 14h7l-1 8 10-12h-7z'],
  ['Rapid','8 – <25 min',600,'M21 13a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 8v5l4 2 M9 1h6'],
  ['Classical','25 min or more',1800,'M5 2h14M5 22h14M7 2v4q0 3 5 6-5 3-5 6v4M17 2v4q0 3-5 6 5 3 5 6v4M8 19h8'],
] as const
export function control(category:string) {
  return controls.find(c => c[0].toUpperCase() === category) ?? controls[2]
}
export function Tabs({category, prefix}:{category:string,prefix:string}) {
  return <nav className="tabs" aria-label="Time control">{controls.map(([name,time,,path]) =>
    <a key={name} href={prefix+name.toUpperCase()} aria-current={category===name.toUpperCase() ? 'page' : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={path}/></svg>
      <span>{name}<small>{time}</small></span></a>)}</nav>
}
export type Player = {userId:string,handle:string,rank:number,rating:number,provisional:boolean,version:number,ratedAt:string}
export function Ladder({category,user}:{category:string,user?:User}) {
  const [name] = control(category)
  const {version,live,reload} = useUpdates({type:'ladder',category})
  const [skip,set] = useState(0)
  const path = '/chess/ladders/'+category
  const {data,error} = useData<Player[]>(pages(path,skip),version)
  const joined = data?.some(p => p.userId===user?.id)
  return <>
    <div className="hero">
      <div className="eyebrow">Rated chess</div>
      <h1>Chess ladders</h1>
      <p>Play rated games. Track your progress. Climb the ranks.</p>
      <div className="row">
        {!user ? <a className="button" href="#register">＋ Join ladder</a> : joined ?
          <a className="button" href={'#profile/'+user.id+'/'+category}>My rating</a> :
          <Form label="＋ Join ladder" submit={async () => {await api(path+'/join',{});reload();return 'Joined '+name}}/>}
        <a className="button outline" href={'#report/'+category}>Report result ↗</a>
      </div>
    </div>
    <Tabs category={category} prefix="#ladders/"/>
    <div className="columns">
      <section className="ranking"><div className="split"><h2>{name} rankings</h2><Live live={live}/></div>
      {!data ? <Status error={error}/> : <>
        <div className="scroll"><table><thead><tr><th>Rank</th><th>Player</th><th>Rating</th><th>Games</th><th>Last game</th></tr></thead>
        <tbody>{data.map(p => <tr key={p.userId}>
          <td className={p.rank===1?'gold':''}>{p.rank===1?'♛ ':''}{p.rank}</td>
          <td><a href={'#profile/'+p.userId+'/'+category}>{p.handle}</a></td>
          <td>{Math.round(p.rating)}{p.provisional && <abbr title="Provisional rating">?</abbr>}</td>
          <td>{p.version}</td><td>{p.ratedAt ? new Date(p.ratedAt).toLocaleDateString() : '—'}</td>
        </tr>)}</tbody></table></div>
        {!data.length && <div className="empty"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v5a6 6 0 1 1-12 0z M6 5H2q0 7 6 7 M18 5h4q0 7-6 7 M12 14v6 M7 21h10"/></svg>
          <h3>{skip ? 'No more players' : 'The first spot is open'}</h3>{!skip && <p>Join the {name} ladder to claim it.</p>}</div>}
        <Pager skip={skip} set={set} count={data.length}/></>}
      </section>
      <section><h2>How it works</h2>
        <ol><li><strong>Join a ladder</strong><p>Start at 1500 in each time control.</p></li>
        <li><strong>Report your game</strong><p>Both players must be on the same ladder.</p></li>
        <li><strong>Confirm the result</strong><p>Your opponent has 24 hours to confirm or dispute.</p></li></ol>
        <details><summary>Rating rules</summary><p>Glicko-2 ratings are provisional (?) while deviation is at least 110. Game time is base time plus 40 increments.</p></details>
      </section>
    </div></>
}

type Change = {version:number,link?:string,finishedAt:string,ratedAt:string,before:{rating:number},after:{rating:number,rd:number}}
export function Profile({id,category,user}:{id:string,category:string,user?:User}) {
  const [skip,set] = useState(0)
  const {version} = useUpdates({type:'ladder',category})
  const {data,error} = useData<Change[]>(pages('/chess/ladders/'+category+'/'+id+'/history',skip),version)
  const profile = useData<{handle:string,category:string,version:number,rating:number,provisional:boolean}[]>('/chess/ladders/profiles/'+id+'/ratings',version)
  if (!profile.data) return <Status error={profile.error}/>
  const handle = profile.data[0]?.handle ?? (id===user?.id ? user.handle : undefined)
  if (!handle) return <p>Player not on a ladder.</p>
  const current = profile.data.find(row=>row.category===category)
  const scores = data?.length ? [data[0].before.rating,...data.map(d=>d.after.rating)] : []
  const low = Math.min(...scores)
  const span = Math.max(...scores)-low
  return <><div className="split"><h1>{handle}</h1>{current && user?.id!==id && <a className="button" href={'#report/'+category+'/'+id}>Report result</a>}</div>
    <Tabs prefix={'#profile/'+id+'/'} category={category}/>
    <section><h2>{control(category)[0]} rating history</h2>
    {current && <code>{Math.round(current.rating)}{current.provisional && <abbr title="Provisional rating">?</abbr>} · {current.version} games</code>}
    {!data ? <Status error={error}/> : !data.length ? <p>No rated games on this page.</p> : <>
    <svg className="chart" viewBox="0 0 600 140" role="img" aria-label="Ratings by game, listed below">
      <polyline points={scores.map((score,i)=>[10+i*580/data.length,span ? 130-(score-low)*120/span : 70].join(',')).join(' ')}/>
    </svg>
    <div className="scroll"><table><thead><tr><th>Game</th><th>Date</th><th>Rating</th><th>Change</th></tr></thead>
      <tbody>{data.map(d=>{
        const delta=Math.round(d.after.rating)-Math.round(d.before.rating)
        return <tr key={d.version}><td>{d.link ? <a href={d.link} target="_blank" rel="noreferrer">{d.version} ↗</a> : d.version}</td><td>{date(d.finishedAt)}</td>
          <td>{Math.round(d.after.rating)}{d.after.rd>=110 && <abbr title="Provisional rating">?</abbr>}</td>
          <td className={delta<0?'down':'up'}>{delta>0?'+':''}{delta}</td></tr>
      })}</tbody></table></div></>}
      <Pager skip={skip} set={set} count={data?.length??0}/>
    </section></>
}
