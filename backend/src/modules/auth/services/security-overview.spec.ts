import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';
import { SessionService } from './session.service';
import { PasswordResetService } from './password-reset.service';
import { PasswordPolicyService } from './password-policy.service';

describe('Auth Security Overview, Sessions & Set Initial Password', () => {
  const userId = new Types.ObjectId();
  const currentSessionId = new Types.ObjectId();
  const otherSessionId = new Types.ObjectId();

  describe('SessionService', () => {
    function createSessionService() {
      const authRepository = {
        listActiveRefreshTokens: jest.fn(),
        listRecentLoginHistoryByUser: jest.fn(),
        revokeSessionById: jest.fn(),
        revokeOtherRefreshTokens: jest.fn(),
        revokeRefreshToken: jest.fn(),
      };
      const usersRepository = {
        findUserByIdWithPassword: jest.fn(),
      };
      const securityLogService = { recordSecurityEvent: jest.fn() };
      const tokenService = {};
      const redisService = { del: jest.fn().mockResolvedValue(undefined) };

      const service = new SessionService(
        authRepository as never,
        usersRepository as never,
        securityLogService as never,
        tokenService as never,
        redisService as never,
      );

      return { service, authRepository, usersRepository, redisService };
    }

    it('returns real security score, sorted active sessions, and recent login history', async () => {
      const { service, authRepository, usersRepository } = createSessionService();
      usersRepository.findUserByIdWithPassword.mockResolvedValue({
        _id: userId,
        auth: {
          email: 'khach@tago.vn',
          emailVerified: true,
          phone: '0905123456',
          phoneVerified: false,
          passwordHash: '$2a$12$hash',
          authProviders: [{ provider: 'LOCAL' }, { provider: 'GOOGLE' }],
        },
        security: {
          passwordChangedAt: new Date('2026-11-15T10:00:00Z'),
          lastLoginAt: new Date('2026-12-03T08:00:00Z'),
          failedLoginAttempts: 0,
        },
      });
      authRepository.listActiveRefreshTokens.mockResolvedValue([
        {
          _id: otherSessionId,
          ipAddress: '14.232.10.2',
          userAgent: 'Mozilla/5.0 (iPhone)',
          createdAt: new Date('2026-12-02T10:00:00Z'),
        },
        {
          _id: currentSessionId,
          ipAddress: '::1',
          userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130',
          createdAt: new Date('2026-12-03T08:00:00Z'),
        },
      ]);
      authRepository.listRecentLoginHistoryByUser.mockResolvedValue([
        {
          _id: new Types.ObjectId(),
          provider: 'LOCAL',
          status: 'SUCCESS',
          ipAddress: '::1',
          userAgent: 'Chrome',
          loggedInAt: new Date('2026-12-03T08:00:00Z'),
        },
      ]);

      const res: any = await service.getSecurityOverview(
        userId.toString(),
        currentSessionId.toString(),
      );

      expect(res.securityScore).toBe(100);
      expect(res.account.hasLocalPassword).toBe(true);
      expect(res.account.passwordHash).toBeUndefined();
      expect(res.account.authProviders).toEqual(['LOCAL', 'GOOGLE']);
      expect(res.activeSessions[0].id).toBe(currentSessionId.toString());
      expect(res.activeSessions[0].isCurrent).toBe(true);
      expect(res.activeSessions[1].isCurrent).toBe(false);
      expect(res.loginHistory).toHaveLength(1);
    });

    it('prevents revoking current session and flushes Redis when revoking another session', async () => {
      const { service, authRepository, redisService } = createSessionService();

      await expect(
        service.revokeSession(
          userId.toString(),
          currentSessionId.toString(),
          currentSessionId.toString(),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      authRepository.revokeSessionById.mockResolvedValueOnce(false);
      await expect(
        service.revokeSession(
          userId.toString(),
          otherSessionId.toString(),
          currentSessionId.toString(),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);

      authRepository.revokeSessionById.mockResolvedValueOnce(true);
      const result = await service.revokeSession(
        userId.toString(),
        otherSessionId.toString(),
        currentSessionId.toString(),
      );

      expect(result).toMatchObject({
        success: true,
        revokedSessionId: otherSessionId.toString(),
      });
      expect(redisService.del).toHaveBeenCalledWith(
        `auth:session:${otherSessionId.toString()}`,
      );
    });

    it('revokes all other sessions and flushes their Redis keys', async () => {
      const { service, authRepository, redisService } = createSessionService();
      const idA = new Types.ObjectId().toString();
      const idB = new Types.ObjectId().toString();
      authRepository.revokeOtherRefreshTokens.mockResolvedValue([idA, idB]);

      const result = await service.revokeOtherSessions(
        userId.toString(),
        currentSessionId.toString(),
      );

      expect(result).toMatchObject({ success: true, revokedCount: 2 });
      expect(redisService.del).toHaveBeenCalledWith(`auth:session:${idA}`);
      expect(redisService.del).toHaveBeenCalledWith(`auth:session:${idB}`);
    });
  });

  describe('PasswordResetService.setInitialPassword', () => {
    function createPasswordResetService() {
      const authRepository = {
        listActiveRefreshTokenIds: jest.fn().mockResolvedValue([]),
        revokeActiveRefreshTokens: jest.fn().mockResolvedValue(undefined),
      };
      const usersRepository = {
        findUserByIdWithPassword: jest.fn(),
        setInitialLocalPassword: jest.fn().mockResolvedValue(undefined),
        updatePassword: jest.fn().mockResolvedValue(undefined),
      };
      const securityLogService = {
        recordSecurityEvent: jest.fn().mockResolvedValue(undefined),
      };
      const configService = { get: jest.fn().mockReturnValue('10') };
      const policy = new PasswordPolicyService(configService as never);
      const redisService = { del: jest.fn().mockResolvedValue(undefined) };

      const service = new PasswordResetService(
        authRepository as never,
        usersRepository as never,
        configService as never,
        {} as never,
        {} as never,
        {} as never,
        securityLogService as never,
        policy,
        redisService as never,
      );

      return { service, usersRepository, securityLogService };
    }

    it('allows Google-only user without passwordHash to set an initial password', async () => {
      const { service, usersRepository, securityLogService } =
        createPasswordResetService();
      usersRepository.findUserByIdWithPassword.mockResolvedValue({
        _id: userId,
        auth: {
          email: 'google@tago.vn',
          passwordHash: null,
          authProviders: [{ provider: 'GOOGLE' }],
        },
      });

      const res = await service.setInitialPassword(
        userId.toString(),
        { newPassword: 'MyNewPassword2026!' },
        { ipAddress: '::1' },
      );

      expect(res.message).toContain('Thiết lập mật khẩu thành công');
      expect(usersRepository.setInitialLocalPassword).toHaveBeenCalledWith(
        userId,
        expect.any(String),
      );
      expect(securityLogService.recordSecurityEvent).toHaveBeenCalled();
    });

    it('blocks setInitialPassword if account already has a local password', async () => {
      const { service, usersRepository } = createPasswordResetService();
      usersRepository.findUserByIdWithPassword.mockResolvedValue({
        _id: userId,
        auth: {
          email: 'local@tago.vn',
          passwordHash: '$2a$10$existinghash',
        },
      });

      await expect(
        service.setInitialPassword(
          userId.toString(),
          { newPassword: 'MyNewPassword2026!' },
          {},
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
