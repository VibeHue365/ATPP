import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { Types } from 'mongoose';
import { UsersRepository } from '../../users/repositories/users.repository';
import { UserStatus } from '../../users/schemas/user.schema';
import { RefreshTokenDto } from '../dto/refresh-token.dto';
import { AuthRepository } from '../repositories/auth.repository';
import { SecurityEventType } from '../schemas/security-event.schema';
import { IssuedTokens, RequestContext } from '../types/auth.types';
import { SecurityLogService } from './security-log.service';
import { TokenService } from './token.service';
import { RedisService } from '../../../common/redis/redis.service';

@Injectable()
export class SessionService {
  constructor(
    private readonly authRepository: AuthRepository,
    private readonly usersRepository: UsersRepository,
    private readonly securityLogService: SecurityLogService,
    private readonly tokenService: TokenService,
    private readonly redisService: RedisService,
  ) {}

  async refreshToken(
    dto: RefreshTokenDto,
    context: RequestContext,
  ): Promise<IssuedTokens> {
    const { refreshTokenId } = this.tokenService.parseRefreshToken(
      dto.refreshToken,
    );
    const refreshToken =
      await this.authRepository.findRefreshTokenById(refreshTokenId);

    if (!refreshToken || refreshToken.expiresAt.getTime() < Date.now()) {
      throw new UnauthorizedException('Refresh token is invalid');
    }

    if (refreshToken.revokedAt) {
      await this.securityLogService.recordSecurityEvent({
        type: SecurityEventType.RefreshTokenReused,
        userId: refreshToken.userId,
        metadata: {
          refreshTokenId,
          revokedAt: refreshToken.revokedAt,
        },
        context,
      });
      throw new UnauthorizedException('Refresh token is invalid');
    }

    const validToken = await bcrypt.compare(
      dto.refreshToken,
      refreshToken.tokenHash,
    );
    if (!validToken) {
      throw new UnauthorizedException('Refresh token is invalid');
    }

    const nextRefreshTokenId = new Types.ObjectId();
    const revoked = await this.authRepository.revokeRefreshTokenIfActive(
      new Types.ObjectId(refreshTokenId),
      refreshToken.userId,
      nextRefreshTokenId,
    );
    if (!revoked) {
      await this.securityLogService.recordSecurityEvent({
        type: SecurityEventType.RefreshTokenReused,
        userId: refreshToken.userId,
        metadata: {
          refreshTokenId,
          reason: 'ATOMIC_ROTATION_CONFLICT',
        },
        context,
      });
      throw new UnauthorizedException('Refresh token is invalid');
    }

    // Xóa cache phiên cũ
    await this.redisService.del(`auth:session:${refreshTokenId}`);

    const user = await this.usersRepository.findUserById(refreshToken.userId);
    if (!user || user.accountStatus !== UserStatus.Active) {
      throw new UnauthorizedException('User is not active');
    }

    return this.tokenService.issueTokens(
      user._id,
      user.auth.emailNormalized,
      context,
      {
        refreshTokenId: nextRefreshTokenId,
        familyId: refreshToken.familyId ?? refreshTokenId,
      },
    );
  }

  async logout(
    userId: string,
    sessionId: string,
  ): Promise<Record<string, unknown>> {
    const userObjectId = new Types.ObjectId(userId);
    await this.authRepository.revokeRefreshToken(
      new Types.ObjectId(sessionId),
      userObjectId,
    );

    // Xóa cache phiên ngay lập tức
    await this.redisService.del(`auth:session:${sessionId}`);

    return { message: 'Logout success' };
  }

  async getSecurityOverview(
    userId: string,
    currentSessionId: string,
  ): Promise<Record<string, unknown>> {
    const userObjectId = new Types.ObjectId(userId);
    const [user, activeTokens, recentLogins] = await Promise.all([
      this.usersRepository.findUserByIdWithPassword(userObjectId),
      this.authRepository.listActiveRefreshTokens(userObjectId),
      this.authRepository.listRecentLoginHistoryByUser(userObjectId, 10),
    ]);

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản.');
    }

    const emailVerified = Boolean(user.auth?.emailVerified);
    const phone = user.auth?.phone || null;
    const hasPhone = Boolean(phone && phone.trim().length > 0);
    const hasLocalPassword = Boolean(user.auth?.passwordHash);
    const authProviders = Array.from(
      new Set(
        (user.auth?.authProviders || [])
          .map((entry) => entry?.provider)
          .filter(Boolean),
      ),
    );
    const hasGoogleProvider = authProviders.includes('GOOGLE' as any);

    let securityScore = 0;
    if (emailVerified) securityScore += 40;
    if (hasLocalPassword || hasGoogleProvider) securityScore += 35;
    if (hasPhone) securityScore += 25;

    const rawSessions = (activeTokens || []).map((token: any) => ({
      id: token._id.toString(),
      isCurrent: token._id.toString() === currentSessionId,
      deviceName: token.deviceName || null,
      ipAddress: token.ipAddress || null,
      userAgent: token.userAgent || null,
      createdAt: token.createdAt || null,
      lastActiveAt: token.updatedAt || token.createdAt || null,
      expiresAt: token.expiresAt || null,
    }));

    // Gom nhóm các phiên trùng cùng thiết bị (cùng deviceName/userAgent & IP) để tránh hiển thị lặp 1 thiết bị nhiều lần
    const dedupMap = new Map<string, (typeof rawSessions)[number]>();
    for (const session of rawSessions) {
      const deviceKey = `${String(session.deviceName || session.userAgent || 'unknown').trim()}::${String(session.ipAddress || '').trim()}`;
      const existing = dedupMap.get(deviceKey);
      if (!existing) {
        dedupMap.set(deviceKey, session);
        continue;
      }
      const existingTime = new Date(existing.lastActiveAt || existing.createdAt || 0).getTime();
      const currentTime = new Date(session.lastActiveAt || session.createdAt || 0).getTime();
      if (session.isCurrent && !existing.isCurrent) {
        dedupMap.set(deviceKey, {
          ...session,
          lastActiveAt: currentTime >= existingTime ? session.lastActiveAt : existing.lastActiveAt,
        });
      } else if (!existing.isCurrent && currentTime > existingTime) {
        dedupMap.set(deviceKey, session);
      } else if (existing.isCurrent && currentTime > existingTime) {
        existing.lastActiveAt = session.lastActiveAt;
      }
    }

    const activeSessions = Array.from(dedupMap.values());

    // Đưa phiên hiện tại lên đầu danh sách để dễ quan sát
    activeSessions.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));

    return {
      account: {
        email: user.auth?.email || '',
        emailVerified,
        phone,
        phoneVerified: Boolean(user.auth?.phoneVerified),
        hasLocalPassword,
        authProviders,
        passwordChangedAt: user.security?.passwordChangedAt || null,
        lastLoginAt: user.security?.lastLoginAt || null,
        failedLoginAttempts: Number(user.security?.failedLoginAttempts || 0),
      },
      securityScore,
      activeSessions,
      loginHistory: (recentLogins || []).map((entry: any) => ({
        id: entry._id.toString(),
        provider: entry.provider || 'LOCAL',
        status: entry.status || 'SUCCESS',
        ipAddress: entry.ipAddress || null,
        userAgent: entry.userAgent || null,
        loggedInAt: entry.loggedInAt || entry.createdAt || null,
        failureReason: entry.failureReason || null,
      })),
    };
  }

  async revokeSession(
    userId: string,
    targetSessionId: string,
    currentSessionId: string,
  ): Promise<Record<string, unknown>> {
    if (!Types.ObjectId.isValid(targetSessionId)) {
      throw new BadRequestException('Mã phiên đăng nhập không hợp lệ.');
    }
    if (targetSessionId === currentSessionId) {
      throw new BadRequestException(
        'Không thể thu hồi phiên hiện tại tại đây. Vui lòng sử dụng nút Đăng xuất.',
      );
    }

    const userObjectId = new Types.ObjectId(userId);
    const revoked = await this.authRepository.revokeSessionById(
      new Types.ObjectId(targetSessionId),
      userObjectId,
    );
    if (!revoked) {
      throw new NotFoundException(
        'Phiên đăng nhập không tồn tại hoặc đã được đăng xuất trước đó.',
      );
    }

    await this.redisService.del(`auth:session:${targetSessionId}`);

    return {
      success: true,
      revokedSessionId: targetSessionId,
      message: 'Đã đăng xuất khỏi thiết bị thành công.',
    };
  }

  async revokeOtherSessions(
    userId: string,
    currentSessionId: string,
  ): Promise<Record<string, unknown>> {
    if (!Types.ObjectId.isValid(currentSessionId)) {
      throw new BadRequestException('Phiên hiện tại không hợp lệ.');
    }

    const userObjectId = new Types.ObjectId(userId);
    const revokedIds = await this.authRepository.revokeOtherRefreshTokens(
      userObjectId,
      new Types.ObjectId(currentSessionId),
    );

    if (revokedIds.length > 0) {
      await Promise.all(
        revokedIds.map((id) => this.redisService.del(`auth:session:${id}`)),
      );
    }

    return {
      success: true,
      revokedCount: revokedIds.length,
      message:
        revokedIds.length > 0
          ? `Đã đăng xuất khỏi ${revokedIds.length} thiết bị khác.`
          : 'Không có thiết bị nào khác đang đăng nhập.',
    };
  }
}
