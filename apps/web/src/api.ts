import { useEffect, useState } from 'react'
import { io } from 'socket.io-client'

export type User = { id: string, handle: string, email: string, role: string }
let access = ''
let offset = 0
export const now = () => Date.now() + offset
export const date = (value: string) => new Date(value).toLocaleString()
export function local(value = new Date(now()).toISOString()) {
  const time = new Date(value)
  return new Date(+time - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
const marker = 'zugzwang-session'
let session = localStorage.getItem(marker)
window.addEventListener('storage', event => {
  if (event.key === marker) location.reload()
})
function lock<T>(work: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request(marker, work) : work()
}
export function forget() {
  access = ''
  if (session === localStorage.getItem(marker)) localStorage.removeItem(marker)
  location.replace('#ladders')
  location.reload()
}
type Token = { accessToken: string }
export async function login(email: string, password: string) {
  await lock(async () => {
    access = (await api<Token>('/auth/login', { email, password })).accessToken
    session = crypto.randomUUID()
    localStorage.setItem(marker, session)
  })
}
function refresh(previous: string) {
  return lock(async () => {
    if (previous !== access || !session || session !== localStorage.getItem(marker)) return
    access = (await api<Token>('/auth/refresh', {})).accessToken
  })
}
export async function restore() {
  if (!session) return
  await refresh('')
  return api<User>('/users/me')
}
export async function api<T = unknown>(path: string, data?: unknown, method = data === undefined ? 'GET' : 'POST', retry = true): Promise<T> {
  const token = access
  const response = await fetch('/api' + path, {
    method, cache: 'no-store', body: JSON.stringify(data),
    headers: { 'X-CSRF': '1', ...(data !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }) },
  })
  const server = Date.parse(response.headers.get('date') ?? '')
  if (server) offset = server - Date.now()
  if (response.status === 401 && path === '/auth/refresh') forget()
  if (response.status === 401 && token && retry && !path.startsWith('/auth/login') && path !== '/auth/refresh') {
    await refresh(token)
    return api<T>(path, data, method, false)
  }
  if (response.status === 204) return undefined as T
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) throw new Error(body?.message || 'Request failed. Please retry.')
  return body
}

export function useData<T>(path: string, version = 0): {data?:T,error?:string} {
  const [result, set] = useState<{ path: string, data?: T, error?: string }>()
  useEffect(() => {
    if (!path) return
    let active = true
    api<T>(path).then(data => {
      if (active) set({ path, data })
    }, error => {
      if (active) set({ path, error: error.message })
    })
    return () => { active = false }
  }, [path, version])
  return result?.path === path ? result : {}
}

export function useUpdates(room?: {type: 'ladder', category:string} | {type:'league',id:string}) {
  const [version, update] = useState(0)
  const [live, online] = useState(false)
  const key = JSON.stringify(room)
  useEffect(() => {
    let active = true
    let retry: number
    let pending: number | undefined
    const change = () => {
      if (!active || pending !== undefined) return
      pending = window.setTimeout(() => { pending = undefined; update(n => n + 1) }, 200)
    }
    const poll = window.setInterval(change, 20000)
    const socket = io({ transports: ['websocket'], autoConnect: false, reconnection: false })
    function reconnect() {
      if (!active) return
      online(false)
      clearTimeout(retry)
      retry = window.setTimeout(connect, 4000)
    }
    async function connect() {
      try {
        if (room?.type==='league') await api('/users/me')
        const token = room?.type==='league' ? access : (await api<{token:string}>('/realtime/ticket')).token
        if (active) {
          socket.auth = { token }
          socket.connect()
        }
      } catch { reconnect() }
    }
    socket.on('connect_error', reconnect).on('disconnect', reconnect).on('changed', change)
    socket.on('connect', async () => {
      try {
        const reply = await socket.timeout(8000).emitWithAck('subscribe', JSON.parse(key))
        if (!reply.room) throw new Error('Subscription denied')
        if (active && socket.connected) { online(true); change() }
      } catch { socket.disconnect(); reconnect() }
    })
    function offline() {
      online(false)
      socket.disconnect()
      clearTimeout(retry)
    }
    function resume() {
      change()
      clearTimeout(retry)
      if (key && !socket.connected) void connect()
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', resume)
    if (key) void connect()
    return () => {
      active = false
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', resume)
      socket.disconnect()
      clearTimeout(pending)
      clearTimeout(retry)
      clearInterval(poll)
    }
  }, [key])
  return { version, live, reload: () => update(n => n + 1) }
}
