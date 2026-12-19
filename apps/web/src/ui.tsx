import { useState, type ReactNode } from 'react'
export type Fields = Record<string, string>
export function Form({ children, submit, label, reset, secondary }: {
  children?: ReactNode, submit: (fields: Fields) => Promise<unknown>, label: string, reset?: boolean, secondary?: boolean
}) {
  const [busy, set] = useState(false)
  const [message, say] = useState('')
  const [error, fail] = useState('')
  return <form onSubmit={async event => {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form)) as Fields
    set(true); say(''); fail('')
    try {
      const result = await submit(values)
      if (reset) form.reset()
      if (typeof result === 'string') say(result)
    } catch (e) { fail(e instanceof Error ? e.message : 'Please retry.') }
    finally { set(false) }
  }}>
    <fieldset disabled={busy}>{children}<button className={secondary ? 'outline' : ''}>{busy ? 'Working…' : label}</button></fieldset>
    {error && <span role="alert">{error}</span>}{message && <span role="status">{message}</span>}
  </form>
}
export function Status({error}: {error?: string}) {
  return error ? <p role="alert">{error}</p> : <p role="status">Loading…</p>
}
export function Live({live}: {live:boolean}) {
  return <small className={live ? 'live' : ''} role="status">{live ? 'Live' : 'Connecting · auto-refresh on'}</small>
}
export function pages(path:string, skip:number) {
  return path + (path.includes('?') ? '&' : '?') + 'take=50&skip=' + skip
}
export function Pager({skip, set, count}: {skip:number, set:(n:number)=>void, count:number}) {
  if (!skip && count < 50) return null
  return <div className="row"><button disabled={!skip} onClick={() => set(skip-50)}>Previous</button>
    Page {skip/50+1}<button disabled={count < 50} onClick={() => set(skip+50)}>Next</button></div>
}
