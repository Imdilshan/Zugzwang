import http from 'k6/http'
import exec from 'k6/execution'
import { Counter, Trend } from 'k6/metrics'

const reads = new Trend('read_ms', true)
const writes = new Trend('write_ms', true)
const leaks = new Counter('frozen_changes')
const count = new Counter('frozen_reads')
const scenario = (rate, fn) => ({
  executor: 'constant-arrival-rate', rate, timeUnit: '1s', duration: '10m',
  preAllocatedVUs: rate * 3, maxVUs: rate * 10, exec: fn,
})

export const options = {
  scenarios: { reads: scenario(90, 'read'), writes: scenario(10, 'write') },
  thresholds: {
    read_ms: ['p(95)<250'], write_ms: ['p(95)<500'], http_req_failed: ['rate<0.01'],
    dropped_iterations: ['count==0'], frozen_changes: ['count==0'], frozen_reads: ['count>0'],
  },
}

const api = 'http://api:3000'
const root = api + '/contests/' + fixture.id
const ladder = api + '/chess/ladders/BLITZ'
let frozen

export function read() {
  const board = exec.scenario.iterationInTest % 2 === 0
  const response = http.get(board ? root + '/scoreboard' : ladder)
  reads.add(response.timings.duration)
  if (board && response.status === 200) {
    const data = JSON.parse(response.body)
    if (data.state === 'FROZEN' || data.state === 'ENDED') {
      const rows = JSON.stringify(data.rows)
      if (!frozen) frozen = rows
      count.add(1)
      leaks.add(!data.frozen || rows !== frozen ? 1 : 0)
    }
  }
}

export function write() {
  const i = exec.scenario.iterationInTest
  const revision = Math.floor(i / fixture.attempts.length)
  const sequence = fixture.attempts[i % fixture.attempts.length]
  const judge = i < 5200
  const response = http.post(judge ? root + '/attempts/' + sequence + '/verdicts' : ladder + '/join',
    JSON.stringify(judge ? { expectedRevision: revision, decision: revision % 2 ? 'WA' : 'AC' } : {}),
    { headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + fixture.token } })
  writes.add(response.timings.duration)
}
