import http from 'k6/http'
import exec from 'k6/execution'
import { Trend } from 'k6/metrics'

const reads = new Trend('read_ms', true)
const writes = new Trend('write_ms', true)
const scenario = (rate, fn) => ({
  executor: 'constant-arrival-rate', rate, timeUnit: '1s', duration: fixture.seconds + 's',
  preAllocatedVUs: rate * 3, maxVUs: rate * 10, exec: fn,
})

export const options = {
  scenarios: { reads: scenario(90, 'read'), writes: scenario(5, 'write') },
  thresholds: {
    read_ms: ['p(95)<250'], write_ms: ['p(95)<500'], http_req_failed: ['rate<0.01'],
    dropped_iterations: ['count==0'],
  },
}

const api = 'http://api:3000'
const ladder = api + '/chess/ladders/BLITZ'
const players = fixture.players

export function read() {
  const i = exec.scenario.iterationInTest
  const player = players[Math.floor(i / 2) % players.length]
  const response = http.get(i % 2 ? ladder + '/' + player.id + '/history' : ladder)
  reads.add(response.timings.duration)
}

function post(path, user, body, name) {
  const response = http.post(api + path, JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + user.accessToken },
    tags: { name },
  })
  writes.add(response.timings.duration)
  return response
}

export function write() {
  const i = exec.scenario.iterationInTest
  const reporter = players[i % players.length]
  const opponent = players[(i + 1) % players.length]
  const game = post('/chess/reports', reporter, {
    opponentId: opponent.id, color: 'WHITE', outcome: 'WIN', baseSeconds: 300, incrementSeconds: 0,
    finishedAt: new Date(Date.UTC(2020, 0, 1) + i * 3600000).toISOString(),
  }, 'report')
  if (game.status === 201) post('/chess/reports/' + game.json('id') + '/confirm', opponent, {}, 'confirm')
}
