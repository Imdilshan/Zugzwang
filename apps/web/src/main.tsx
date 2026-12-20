import { Invitation, Leagues, NewLeague, Roster } from './features/leagues/Leagues'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { restore, type User } from './api'
import { completeLink } from './features/chess/Lichess'
import { Account, Auth } from './features/auth/Account'
import { Ladder, Profile, control } from './features/chess/Ladders'
import { Games, Report } from './features/chess/Reports'
import './styles/tokens.css'
import './styles/app.css'

function App() {
  const [route,go]=useState(location.hash.slice(1))
  const [user,set]=useState<User>()
  const [linkError,linkFailed]=useState('')
  const [loading,wait]=useState(true)
  const [error,fail]=useState('')
  useEffect(()=>{
    restore().then(async current=>{
      set(current)
      if(location.pathname==='/lichess/callback'){
        try { await completeLink() }
        catch(e) { linkFailed(e instanceof Error ? e.message : 'Could not link your account.') }
        go('account')
      }
    },e=>fail(e.message)).finally(()=>wait(false))
    const navigate=()=>{go(location.hash.slice(1));window.scrollTo(0,0)}
    window.addEventListener('hashchange',navigate)
    return ()=>window.removeEventListener('hashchange',navigate)
  },[])
  const [page,id='',handle='']=route.split('/')
  const category=control(id)[0].toUpperCase()
  const league=['leagues','new-league','invite'].includes(page)
  const games=['games','report'].includes(page)
  function screen() {
    if(loading) return <p>Loading…</p>
    if(error) return <section role="alert">{error}<button onClick={()=>location.reload()}>Retry</button></section>
    if(page==='profile' && /^[a-f0-9-]{36}$/.test(id))
      return <Profile user={user} id={id} category={control(handle)[0].toUpperCase()}/>
    if(!user && league) {
      const base=page==='invite'?'invite/'+id:page==='leagues'&&id&&id!=='register'?'leagues/'+id:page
      const register=handle==='register'||id==='register'
      return <Auth register={register} switchTo={'#'+base+(register?'':'/register')} done={u=>{
        set(u)
        location.replace('#'+base)
      }}/>
    }
    if(!user && (games || ['account','register','login','admin'].includes(page))) {
      return <Auth register={page==='register'} done={u=>{
        set(u)
        if(['login','register'].includes(page)) location.hash=sessionStorage.getItem('return')||'ladders'
        sessionStorage.removeItem('return')
      }}/>
    }
    if(user){
      if(page==='invite') return <Invitation token={id}/>
      if(page==='new-league') return <NewLeague/>
      if(page==='leagues') return /^[a-f0-9-]{36}$/.test(id) ? <Roster id={id} user={user}/> : <Leagues user={user}/>
      if(page==='account') return <>{linkError && <p role="alert">{linkError}</p>}<Account user={user}/></>
      if(page==='report') return <Report category={category} opponent={handle}/>
      if(page==='games'||(page==='admin' && user.role==='ADMIN')) return <Games user={user} admin={page==='admin'}/>
    }
    return <Ladder category={category} user={user}/>
  }
  const remember=()=>{if(!['login','register','invite'].includes(page)) sessionStorage.setItem('return',route)}
  return <>
    <header><div className="wrap bar">
      <a className="brand" href="#ladders"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M2 3h28L19 14h-8l5-5H2zM30 29H2l11-11h8l-5 5h14zM2 13h5v5H2zM25 14h5v5h-5z"/></svg>Zugzwang</a>
      <nav aria-label="Main">
        <a className={!games&&['','ladders','profile'].includes(page)?'active':''} href="#ladders">Ladders</a>
        <a className={league?'active':''} href="#leagues">Leagues</a>
        <a className={games?'active':''} href="#games">My games</a>
        {user?.role==='ADMIN' && <a href="#admin">Disputes</a>}
      </nav>
      {!loading && <div className="row" onClick={remember}>{user?<a href="#account">{user.handle}</a>:<>
        <a href={page==='invite'?'#invite/'+id:'#login'}>Log in</a><a className="button" href={page==='invite'?'#invite/'+id+'/register':'#register'}>Sign up</a></>}</div>}
    </div></header>
    <main className="wrap" key={route}>{screen()}</main>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
