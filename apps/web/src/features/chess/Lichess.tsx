import { api, useData } from '../../api'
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
  const {data,error} = useData<{lichessId:string|null}>('/lichess')
  if (!data) return <Status error={error}/>
  return <div className="problem">
    <h2>Lichess</h2>
    {data.lichessId ? <>
      <p>Linked as {data.lichessId}. Both players must link accounts and join the matching ladder.</p>
      <Form label="Import rated game" reset submit={async ({game})=>{
        const id = /^(?:https?:\/\/(?:www\.)?lichess\.org\/)?([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:[/?#].*)?$/.exec(game.trim())?.[1]
        if (!id) throw new Error('Enter an eight-character game ID or a Lichess game URL.')
        await api('/lichess/import',{gameId:id})
        location.hash='games'
      }}><label>Game ID or URL<input name="game" required autoComplete="off" maxLength={2048}/></label></Form>
    </> : <>
      <p>Link one Lichess identity to verify rated games. This link cannot be changed from your account.</p>
      <Form label="Link Lichess account" submit={async ()=>{
        const result = await api<{url:string}>('/lichess/start',{})
        location.assign(result.url)
      }}/>
    </>}
  </div>
}
