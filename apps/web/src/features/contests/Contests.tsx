import { useRef, useState } from 'react'
import { api, date, useData, useUpdates, type User } from '../../api'
import { Form, Live, pages, Pager, Status } from '../../ui'
import { Board, Clock, type Setup, type Contest, type Standings } from './Board'
import { Staff } from './Staff'

export function Contests({user,filter}:{user?:User,filter:string}) {
  const [skip,set]=useState(0)
  const {version}=useUpdates()
  const staff=user && ['assigned','mine'].includes(filter)
  const {data,error}=useData<Contest[]>(pages('/contests'+(staff?'/'+filter:''),skip),version)
  return <><div className="split"><h1>Programming contests</h1>
    {user?.role==='ORGANIZER' && <a className="button" href="#new">＋ New contest</a>}</div>
    {user && <div className="row"><a href="#contests">Public</a>
      {user.role==='ORGANIZER' && <a href="#contests/mine">My contests</a>}<a href="#contests/assigned">Staff assignments</a></div>}
    <section><h2>{staff ? filter==='mine'?'My contests':'Staff assignments':'All contests'}</h2>
      {!data?<Status error={error}/>:!data.length?<p>No contests on this page.</p>:data.map(c=>
        <article key={c.id} className="split"><div><h3><a href={(staff?'#staff/':'#contest/')+c.id}>{c.title}</a></h3>
          <p>{date(c.startAt)} – {date(c.endAt)}</p></div><code>{c.state}</code></article>)}
      <Pager skip={skip} set={set} count={data?.length??0}/></section>
  </>
}

export function Detail({id,user,staff}:{id:string,user?:User,staff:boolean}) {
  const {version,live,reload}=useUpdates({type:'contest',id,live:staff},staff)
  const path='/contests/'+id+'/'
  const {data:c,error}=useData<Setup>(path+(staff?'setup':'overview'),version)
  const board=useData<Standings>(path+'scoreboard'+(staff?'/live':''),version)
  const entry=useData<{team?:string,permission?:string}>(user?path+'entry':'',version)
  const request=useRef({key:'',id:''})
  if(!c) return <Status error={error}/>
  const {permission,team}=entry.data??{}
  return <>
    <div className="split"><h1>{c.title}</h1><Live live={live}/></div>
    <div className="row"><strong role="status">{c.state}</strong><Clock contest={c} reload={reload}/>
      {staff && <strong>Staff view · unfiltered</strong>}
      {permission && c.state!=='DRAFT' && <a href={(staff?'#contest/':'#staff/')+id}>{staff?'Public board':'Staff view'}</a>}</div>
    <p>{date(c.startAt)} – {date(c.endAt)}</p>
    {user && !entry.data && <Status error={entry.error}/>}
    {team && <strong>Competing as {team}</strong>}
    {!staff && c.state==='SCHEDULED' && !user && <a className="button" href="#login">Log in to enter</a>}
    {entry.data && !team && !permission && c.state==='SCHEDULED' && <section>
      <Form label="Enter contest" submit={async f=>{await api(path+'join',f);reload()}}>
        <label>Solo entry name<input required name="name" defaultValue={user?.handle}/></label>
      </Form></section>}
    {board.data?<Board data={board.data}/>:<Status error={board.error}/>}
    {!!c.problems.length && <section><h2>Problems</h2>{c.problems.map(p=>
      <details key={p.label}><summary>Problem {p.label}</summary><pre>{p.statement}</pre></details>)}
      {team && ['RUNNING','FROZEN'].includes(c.state) && <Form reset label="Submit attempt" submit={async f=>{
        const key=JSON.stringify(f)
        if(request.current.key!==key) request.current={key,id:crypto.randomUUID()}
        const result=await api<{sequence:number}>(path+'attempts',{requestId:request.current.id,label:f.label,note:f.note||undefined,link:f.link||undefined})
        request.current.key=''
        reload()
        return 'Attempt #'+result.sequence+' received'
      }}><label>Problem<select name="label">{c.problems.map(p=><option key={p.label}>{p.label}</option>)}</select></label>
      <label>Solution URL (optional)<input name="link" type="url"/></label>
      <label>Note (optional)<textarea name="note" maxLength={2000}/></label></Form>}
    </section>}
    {staff && permission && <Staff contest={c} permission={permission} version={version} reload={reload} board={board.data}/>}
  </>
}
