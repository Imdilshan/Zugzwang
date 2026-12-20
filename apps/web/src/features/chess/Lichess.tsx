import { useEffect, useState } from 'react'
import { api, date, useData } from '../../api'
import { Form, Status } from '../../ui'

export async function completeLink() {
  const params = new URLSearchParams(location.search)
  history.replaceState(null, '', '/#account')
  const code = params.get('code')
  const state = params.get('state')
  if (!code || !state) throw new Error('Lichess authorization was cancelled. You can start again.')
  await api('/lichess/complete', { code, state })
}

export function Lichess() {
  const [version, refresh] = useState(0)
  const {data,error} = useData<{lichessId:string|null,syncedAt:string|null,pending:boolean,syncSkipped:number}>('/lichess',version)
  useEffect(()=>{
    if (!data?.lichessId) return
    const timer = setInterval(()=>refresh(n=>n+1),data.pending?2000:30000)
    return ()=>clearInterval(timer)
  },[data?.pending,data?.lichessId])
  if (!data) return <Status error={error}/>
  return <div className="problem">
    <h2>Lichess</h2>
    {data.lichessId ? <>
      <p>Linked as {data.lichessId}. Rated standard games sync every five minutes, starting with the last 30 days.</p>
      <p>Sync joins the matching ladders. Games against unlinked opponents use their Lichess rating and estimated rating deviation. Up to five games per opponent count each UTC day.</p>
      <p role="status">{data.pending ? 'Syncing games…' : data.syncedAt ? 'Last successful sync · '+date(data.syncedAt) : 'Waiting for the first sync.'}</p>
      {data.syncSkipped>0 && <p>{data.syncSkipped} skipped in the last scan due to limits or conflicting reports.</p>}
      {!data.pending && <Form label="Sync now" submit={async ()=>{
        await api('/lichess/sync',{})
        refresh(n=>n+1)
      }}/>}
      <a href="#games">View my games →</a>
    </> : <>
      <p>Link one Lichess identity to automatically rate your last 30 days of standard rated games and future games. This link cannot be changed from your account.</p>
      <Form label="Link Lichess account" submit={async ()=>{
        const result = await api<{url:string}>('/lichess/start',{})
        location.assign(result.url)
      }}/>
    </>}
  </div>
}
