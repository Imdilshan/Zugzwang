import { useState } from 'react'
import { api, date, local, useData } from '../../api'
import { Form, pages, Pager, Status } from '../../ui'
import { Board, type Setup, type Standings } from './Board'

export function Editor({contest:c,reload}:{contest?:Setup,reload?:()=>void}) {
  const [keys,set]=useState(()=>c?.problems.map((_,i)=>String(i))??['0'])
  return <section><h2>{c?'Edit draft':'New contest'}</h2>
    <Form label="Save draft" submit={async f=>{
      const result=await api<Setup>(c?'/contests/'+c.id:'/contests',{
        title:f.title,startAt:new Date(f.startAt).toISOString(),durationMinutes:+f.duration,
        freezeMinutes:+f.freeze,revealAt:f.reveal?new Date(f.reveal).toISOString():undefined,
        problems:keys.map(k=>({label:f['label'+k],statement:f['statement'+k]}))
      },c?'PUT':'POST')
      if(reload) reload()
      else location.hash='staff/'+result.id
      return 'Draft saved'
    }}>
      <label>Title<input required maxLength={100} name="title" defaultValue={c?.title}/></label>
      <div className="pair">
        <label>Start (local)<input required type="datetime-local" name="startAt" defaultValue={c && local(c.startAt)}/></label>
        <label>Auto-reveal (optional, local)<input type="datetime-local" name="reveal" defaultValue={c?.revealAt?local(c.revealAt):''}/></label>
        <label>Duration in minutes<input required type="number" min="1" name="duration" defaultValue={c?(Date.parse(c.endAt)-Date.parse(c.startAt))/60000:300}/></label>
        <label>Freeze last minutes (0 disables)<input required type="number" min="0" name="freeze" defaultValue={c?c.freezeAt?(Date.parse(c.endAt)-Date.parse(c.freezeAt))/60000:0:60}/></label>
      </div>
      {keys.map(k=><div className="problem" key={k}>
        <label>Problem label<input required pattern="[a-zA-Z][a-zA-Z0-9]{0,7}" name={'label'+k} defaultValue={c?.problems[+k]?.label}/></label>
        <label>Statement<textarea required name={'statement'+k} defaultValue={c?.problems[+k]?.statement}/></label>
        {keys.length>1 && <button className="outline" type="button" onClick={()=>set(keys.filter(x=>x!==k))}>Remove problem</button>}
      </div>)}
      <button className="outline" type="button" onClick={()=>set([...keys,crypto.randomUUID()])}>＋ Add problem</button>
    </Form></section>
}
const decisions:Record<string,string>={PENDING:'Pending',AC:'Accepted',WA:'Wrong answer',TLE:'Time limit exceeded',
  MLE:'Memory limit exceeded',RTE:'Runtime error',CE:'Compile error'}
type Attempt={sequence:number,teamId:string,label:string,recordedAt:string,decision:string,revision:number,note?:string,link?:string}
export function Staff({contest:c,permission,version,reload,board}:{
  contest:Setup,permission:string,version:number,reload:()=>void,board?:Standings
}) {
  const [skip,set]=useState(0)
  const path='/contests/'+c.id+'/'
  const {data,error}=useData<Attempt[]>(pages(path+'attempts',skip),version)
  const [replay,show]=useState<Standings>()
  const manager=permission!=='JUDGE'
  const action=({DRAFT:'schedule',RUNNING:'freeze',ENDED:'reveal'} as Record<string,string>)[c.state]
  return <>
    {manager && c.state==='DRAFT' && <Editor contest={c} reload={reload}/>}
    {manager && c.state!=='FINALIZED' && <section><h2>Organizer panel</h2>
      {action && <Form label={{schedule:'Schedule saved draft',freeze:'Freeze public board',reveal:'Reveal final standings'}[action]!}
        submit={async()=>{await api(path+action,{});reload()}}/>}
      {permission==='OWNER' && <details><summary>External judge</summary>
        <p>Contest ID <code>{c.id}</code></p>
        <p>Post signed verdicts to <code>{location.origin}/api/contests/judge/webhook</code>. Replacing the public key immediately revokes the previous key.</p>
        <Form reset label="Set judge key" submit={async f=>{
          await api(path+'judge-key',f,'PUT')
          return 'Public key saved'
        }}><label>Ed25519 public key (base64url)<input name="publicKey" required pattern="[A-Za-z0-9_\-]{43}"/></label></Form>
        <Form secondary label="Disable judge" submit={async()=>{
          await api(path+'judge-key',{publicKey:null},'PUT')
          return 'External judging disabled'
        }}/>
      </details>}
      {permission==='OWNER' && <details><summary>Assign staff</summary>
        <Form reset label="Assign" submit={async f=>{await api(path+'staff',f);return 'Staff assigned'}}>
          <label>Player ID<input name="userId" required/></label>
          <label>Permission<select name="permission"><option>JUDGE</option><option>ORGANIZER</option></select></label>
        </Form></details>}
      {c.state==='SCHEDULED' && <details><summary>Register team</summary>
        <Form reset label="Register team" submit={async f=>{
          await api(path+'teams',{name:f.name,userIds:f.ids.trim().split(/[\s,]+/)});reload();return 'Team registered'
        }}><label>Team name<input required name="name"/></label>
          <label>Player IDs (comma separated)<textarea required name="ids"/></label>
        </Form></details>}
    </section>}
    <section><h2>Judging queue</h2>
      {!data?<Status error={error}/>:!data.length?<p>No attempts on this page.</p>:data.map(a=>
        <article key={a.sequence+'-'+a.revision}>
          <div className="split"><strong>#{a.sequence} · {board?.rows.find(t=>t.id===a.teamId)?.name??a.teamId} · Problem {a.label}</strong>
          <code className={'chip '+a.decision}>{a.decision} · {decisions[a.decision]}</code></div>
          <p>{date(a.recordedAt)}</p>{a.note && <pre>{a.note}</pre>}
          {a.link && <a href={a.link} target="_blank" rel="noreferrer">Submission ↗</a>}
          {c.state!=='FINALIZED' && <Form label="Save verdict" submit={async f=>{
            await api(path+'attempts/'+a.sequence+'/verdicts',{decision:f.decision,expectedRevision:a.revision});reload()
          }}><label>Verdict<select name="decision" defaultValue={a.decision}>
            {Object.entries(decisions).map(([d,name])=><option value={d} key={d}>{d} · {name}</option>)}</select></label></Form>}
        </article>)}
      <Pager skip={skip} set={set} count={data?.length??0}/>
      <details><summary>Replay standings</summary><Form label="Replay" submit={async f=>{
        show(await api<Standings>(path+'replay'+(f.sequence?'?sequence='+f.sequence:'')))
      }}><label>Through event (blank for latest)<input name="sequence" type="number" min="0"/></label></Form>
      {replay && <Board data={replay}/>}</details>
    </section>
  </>
}
