import { Lichess } from '../chess/Lichess'
import { api, date, forget, login, useData, type User } from '../../api'
import { Form, Status } from '../../ui'

export function Auth({register, done, switchTo}: {register:boolean, switchTo?:string, done:(user:User)=>void}) {
  return <section className="compact"><h1>{register ? 'Create account' : 'Log in'}</h1>
    <Form label={register ? 'Sign up' : 'Log in'} submit={async ({email,password,handle}) => {
      if (register) await api('/auth/register', { email,password,handle })
      await login(email,password)
      done(await api<User>('/users/me'))
    }}>
      {register && <label>Handle<input name="handle" autoComplete="username" required pattern="[A-Za-z0-9_]{3,32}" />3–32 letters, digits or underscores</label>}
      <label>Email<input type="email" name="email" autoComplete="email" required /></label>
      <label>Password<input type="password" name="password" required minLength={15} maxLength={128} autoComplete={register ? 'new-password' : 'current-password'} />15–128 characters</label>
    </Form>
    <a href={switchTo ?? (register ? '#login' : '#register')}>{register ? 'Already registered? Log in' : 'Create an account'}</a></section>
}

export function Account({user}:{user:User}) {
  const {data,error} = useData<{id:string,createdAt:string,expiresAt:string}[]>('/auth/sessions')
  return <section><h1>{user.handle}</h1><p>{user.email} · {user.role}</p><p>Player ID <code>{user.id}</code></p>
    <div className="row"><a href={'#profile/'+user.id+'/BLITZ'}>Rating history</a>
      <Form label="Log out" submit={async () => { await api('/auth/logout', {}); forget() }} /></div>
    <Lichess/>
    <h2>Active sessions</h2>{!data ? <Status error={error}/> : data.map(s =>
      <div className="split" key={s.id}>Started {date(s.createdAt)} · expires {date(s.expiresAt)}
        <Form secondary label="Revoke" submit={async () => { await api('/auth/sessions/'+s.id, undefined,'DELETE'); location.reload() }}/></div>)}
    <Form secondary label="Log out everywhere" submit={async () => { await api('/auth/sessions',undefined,'DELETE'); forget() }}/>
  </section>
}
