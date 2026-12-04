import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { IdentityAuditService } from '../services/identity-audit.service';
import { IdentityRetentionScheduler } from '../services/identity-retention.scheduler';

@Controller(['admin/identity', 'api/admin/identity'])
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminIdentityController {
  constructor(
    private readonly auditService: IdentityAuditService,
    private readonly retentionScheduler: IdentityRetentionScheduler,
  ) {}

  @Get('audit-logs')
  listAuditLogs(
    @Query('purpose') purpose?: string,
    @Query('contextId') contextId?: string,
    @Query('action') action?: string,
    @Query('actorRole') actorRole?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditService.adminList({
      purpose,
      contextId,
      action,
      actorRole,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 25,
    });
  }

  @Get('audit-logs/verify-chain')
  verifyAuditChain(@Query('limit') limit?: string) {
    return this.auditService.verifyChain(limit ? Number(limit) : 500);
  }

  @Post('retention/run-now')
  runRetentionNow() {
    return this.retentionScheduler.runRetentionSweep();
  }
}
