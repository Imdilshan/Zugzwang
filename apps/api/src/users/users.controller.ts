import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Req } from '@nestjs/common'
import { ApiBearerAuth, ApiDefaultResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger'
import { ErrorResponse, ProfileResponse } from '../common/responses'
import { AuthRequest, Roles } from '../auth/access.guard'
import { log } from '../common/http'
import { PrismaService } from '../common/prisma/prisma.service'

@ApiTags('users')
@ApiDefaultResponse({ type: ErrorResponse })
@ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(private db: PrismaService) {}

  private async profile(id: string) {
    const user = await this.db.user.findUnique({
      where: { id },
      select: { id: true, handle: true, email: true, role: true, createdAt: true },
    })
    if (!user) throw new NotFoundException()
    return user
  }

  @Get('me')
  @ApiOkResponse({ type: ProfileResponse })
  me(@Req() req: AuthRequest) {
    return this.profile(req.userId)
  }

  @Roles('ADMIN')
  @Get(':id')
  @ApiOkResponse({ type: ProfileResponse })
  async lookup(@Req() req: AuthRequest, @Param('id', ParseUUIDPipe) id: string) {
    const user = await this.profile(id)
    log.info({ actor: req.userId, target: id, outcome: 'success' }, 'Admin profile lookup')
    return user
  }
}
