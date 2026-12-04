import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { Roles } from '../../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { IdentityAuditService } from '../services/identity-audit.service';
import { IdentityRetentionScheduler } from '../services/identity-retention.scheduler';
import { IdentityService } from '../services/identity.service';

@Controller(['admin/identity', 'api/admin/identity'])
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('ADMIN')
export class AdminIdentityController {
  constructor(
    private readonly identityService: IdentityService,
    private readonly auditService: IdentityAuditService,
    private readonly retentionScheduler: IdentityRetentionScheduler,
  ) {}

  @Get('overview')
  getOverview() {
    return this.identityService.adminGetOverview();
  }

  @Get('documents')
  listDocuments(
    @Query('purpose') purpose?: string,
    @Query('retentionStatus') retentionStatus?: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.identityService.adminListDocuments({
      purpose,
      retentionStatus,
      search,
      page: page ? Number(page) : 1,
      limit: limit ? Number(limit) : 20,
    });
  }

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
