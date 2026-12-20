const buckets = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, Infinity]
const samples = new Map<string, number>()

function increment(key: string, value = 1) {
  samples.set(key, (samples.get(key) ?? 0) + value)
}

function observe(name: string, seconds: number) {
  increment(name + '_count')
  increment(name + '_sum', seconds)
  for (const bound of buckets) {
    if (seconds <= bound) increment(name + '_bucket{le="' + (bound === Infinity ? '+Inf' : bound) + '"}')
  }
}

export function recordHttp(status: number, elapsedMs: number) {
  increment('zz_http_requests_total{status="' + status + '"}')
  observe('zz_http_duration_seconds', elapsedMs / 1000)
}

export function jobFailure(job: 'expiry' | 'delivery' | 'lichess' | 'seasons') {
  increment('zz_job_failures_total{job="' + job + '"}')
}

export function projected(createdAt: string) {
  observe('zz_projection_lag_seconds', Math.max(0, Date.now() - Date.parse(createdAt)) / 1000)
}

export function metrics() {
  return [
    '# TYPE zz_http_requests_total counter',
    '# TYPE zz_http_duration_seconds histogram',
    '# TYPE zz_job_failures_total counter',
    '# TYPE zz_projection_lag_seconds histogram',
    '# TYPE zz_process_uptime_seconds gauge',
    'zz_process_uptime_seconds ' + process.uptime(),
    ...Array.from(samples, ([key, value]) => key + ' ' + value),
    '',
  ].join('\n')
}
