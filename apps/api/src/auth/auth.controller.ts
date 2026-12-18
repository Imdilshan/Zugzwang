import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UnauthorizedException } from '@nestjs/common'
import { ApiBearerAuth, ApiCookieAuth, ApiCreatedResponse, ApiDefaultResponse, ApiHeader, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { AccessResponse, AccountResponse, ErrorResponse, SessionResponse } from '../common/responses'
import { ServerResponse } from 'node:http'
import { Request } from '../common/http'
import { AuthRequest, Public } from './access.guard'
import { LoginDto, RegisterDto } from './auth.dto'
import { AuthService } from './auth.service'

const cookie = '__Host-refresh'
const attributes = 'Path=/; Secure; HttpOnly; SameSite=Strict'
const csrf = ApiHeader({ name: 'X-CSRF', required: true, description: 'Send 1 from the same origin.' })

function requireHeader(req: Request) {
  if (req.headers['x-csrf'] !== '1') throw new ForbiddenException()
}

function issue(res: ServerResponse, result: Awaited<ReturnType<AuthService['login']>>) {
  res.setHeader('Set-Cookie', cookie + '=' + result.token + '; ' + attributes + '; Expires=' + result.expiresAt.toUTCString())
  return { accessToken: result.accessToken }
}

@ApiTags('auth')
@ApiDefaultResponse({ type: ErrorResponse })
@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public()
  @Post('register')
  @ApiCreatedResponse({ type: AccountResponse })
  register(@Body() input: RegisterDto) {
    return this.auth.register(input)
  }

  @Public()
  @csrf
  @Post('login')
  @ApiOkResponse({ type: AccessResponse, description: 'Sets an HttpOnly refresh cookie.' })
  @HttpCode(200)
  async login(@Body() input: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: ServerResponse) {
    requireHeader(req)
    return issue(res, await this.auth.login(input))
  }

  @Public()
  @csrf
  @ApiCookieAuth(cookie)
  @Post('refresh')
  @ApiOkResponse({ type: AccessResponse, description: 'Rotates the refresh cookie. Reuse revokes this session.' })
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: ServerResponse) {
    requireHeader(req)
    const token = /(?:^|;\s*)__Host-refresh=([\w-]{43})(?:;|$)/.exec(req.headers.cookie ?? '')
    if (!token) throw new UnauthorizedException()
    return issue(res, await this.auth.refresh(token[1]))
  }

  @ApiBearerAuth()
  @Get('sessions')
  @ApiOkResponse({ type: [SessionResponse] })
  sessions(@Req() req: AuthRequest) {
    return this.auth.sessions(req.userId)
  }

  @ApiBearerAuth()
  @Delete('sessions/:id')
  @HttpCode(204)
  revoke(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    return this.auth.revoke(req.userId, id)
  }

  @ApiBearerAuth()
  @Delete('sessions')
  @HttpCode(204)
  revokeAll(@Req() req: AuthRequest) {
    return this.auth.revoke(req.userId)
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: AuthRequest, @Res({ passthrough: true }) res: ServerResponse) {
    await this.auth.revoke(req.userId, req.sessionId)
    res.setHeader('Set-Cookie', cookie + '=; ' + attributes + '; Max-Age=0')
  }
}
