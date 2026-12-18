import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { IncomingMessage, ServerResponse } from 'node:http'
import pino from 'pino'

export const log = pino({
  redact: ['password', 'passwordHash', 'accessToken', 'refreshToken', 'cookie', 'authorization'],
})

export type Request = IncomingMessage & {
  route?: { path: string }
  requestId: string
  ip: string
}

export function requestLog(req: Request, res: ServerResponse, next: () => void) {
  const start = performance.now()
  req.requestId = randomUUID()
  res.setHeader('X-Request-Id', req.requestId)
  res.setHeader('Cache-Control', 'no-store')
  res.once('finish', () => log.info({
    requestId: req.requestId,
    method: req.method,
    route: req.route?.path ?? 'unmatched',
    status: res.statusCode,
    durationMs: Math.round(performance.now() - start),
  }))
  next()
}

export class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

const errors: Record<number, [string, string]> = {
  400: ['INVALID_INPUT', 'Invalid request.'],
  401: ['UNAUTHORIZED', 'Authentication required.'],
  403: ['FORBIDDEN', 'Access denied.'],
  404: ['NOT_FOUND', 'Resource not found.'],
  413: ['TOO_LARGE', 'Request too large.'],
  429: ['RATE_LIMITED', 'Too many requests.'],
  500: ['INTERNAL_ERROR', 'Internal server error.'],
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp()
    const { requestId } = http.getRequest<Request>()
    const res = http.getResponse<ServerResponse>()
    const domain = error instanceof DomainError ? error : undefined
    const status = domain?.status ?? (error instanceof HttpException ? error.getStatus() : 500)
    const [code, message] = errors[status] ?? ['REQUEST_FAILED', 'Request failed.']
    if (status >= 500) {
      log.error({ requestId, status, type: error instanceof Error ? error.name : 'Unknown' })
    }
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ status, code: domain?.code ?? code, message: domain?.message ?? message, requestId }))
  }
}
