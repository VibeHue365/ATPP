import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { Types } from 'mongoose';
import sharp from 'sharp';
import { Readable } from 'stream';
import { BookingStatus } from '../bookings/schemas/booking.schema';
import { BookingItemType } from '../bookings/schemas/booking-item.schema';
import { RentalFulfillmentStatus } from '../bookings/schemas/rental-fulfillment.types';
import { BookingsService } from '../bookings/services/bookings.service';
import {
  ProviderDocumentType,
  VerificationStatus,
} from '../providers/schemas/provider-verification.schema';
import { IdentityAuditAction } from './schemas/identity-audit-log.schema';
import { IdentityPurpose, IdentityRetentionStatus } from './schemas/identity-document.schema';
import { IdentityAuditService } from './services/identity-audit.service';
import { IdentityCryptoService } from './services/identity-crypto.service';
import { IdentityOcrService } from './services/identity-ocr.service';
import { IdentityRetentionScheduler } from './services/identity-retention.scheduler';
import { IdentityWatermarkService } from './services/identity-watermark.service';
import { IdentityService } from './services/identity.service';

function makeConfig(overrides: Record<string, string | undefined> = {}): ConfigService {
  const values: Record<string, string | undefined> = {
    NODE_ENV: 'test',
    IDENTITY_MASTER_KEY: 'test-identity-master-key-at-least-32-chars!!',
    IDENTITY_MASTER_KEY_ID: 'v1',
    IDENTITY_BOOKING_RETENTION_HOURS: '24',
    IDENTITY_KYC_RETENTION_HOURS: '72',
    ...overrides,
  };
  return {
    get: jest.fn((key: string, defaultVal?: unknown) =>
      values[key] !== undefined ? values[key] : defaultVal,
    ),
  } as unknown as ConfigService;
}

function makeQuery<T>(result: T) {
  return {
    sort: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    skip: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
    then: (resolve: (val: T) => void, reject: (err: unknown) => void) =>
      Promise.resolve(result).then(resolve, reject),
  };
}

describe('IdentityModule Security Suite', () => {
  describe('IdentityCryptoService', () => {
    it('performs AES-256-GCM envelope encryption/decryption round-trip and detects tampering', () => {
      const crypto = new IdentityCryptoService(makeConfig());
      const { dek, keyId, encryptedDek } = crypto.generateDek();
      const plain = Buffer.from('cccd-secret-binary-payload');

      const encryptedBuffer = crypto.encryptBufferWithDek(plain, dek);
      expect(encryptedBuffer.subarray(0, 12).toString('ascii')).toBe(
        'TAGO_ENV_V2:',
      );

      const decrypted = crypto.decryptBuffer(encryptedBuffer, {
        keyId,
        encryptedDek,
      });
      expect(decrypted.equals(plain)).toBe(true);

      const textCipher = crypto.encryptTextWithDek('046099001234', dek);
      expect(crypto.decryptTextWithDek(textCipher, dek)).toBe('046099001234');

      // Flip a ciphertext byte -> auth tag verification must fail
      const tampered = Buffer.from(encryptedBuffer);
      tampered[tampered.length - 1] ^= 0xff;
      expect(() =>
        crypto.decryptBuffer(tampered, { keyId, encryptedDek }),
      ).toThrow();
    });

    it('enforces crypto-shredding when encryptedDek is null', () => {
      const crypto = new IdentityCryptoService(makeConfig());
      const { dek, keyId } = crypto.generateDek();
      const encryptedBuffer = crypto.encryptBufferWithDek(
        Buffer.from('sensitive'),
        dek,
      );

      expect(() =>
        crypto.decryptBuffer(encryptedBuffer, { keyId, encryptedDek: null }),
      ).toThrow(ForbiddenException);
    });

    it('remains backward compatible with TAGO_ENC_V1 legacy ciphertexts and plaintext buffers', () => {
      const secret = 'legacy-test-secret';
      const crypto = new IdentityCryptoService(
        makeConfig({ IDENTITY_FINGERPRINT_SECRET: secret }),
      );

      const legacyKey = createHash('sha256').update(secret).digest();
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', legacyKey, iv);
      const plain = Buffer.from('legacy-v1-cccd');
      const enc = Buffer.concat([cipher.update(plain), cipher.final()]);
      const tag = cipher.getAuthTag();
      const v1Payload = Buffer.concat([
        Buffer.from('TAGO_ENC_V1:'),
        iv,
        tag,
        enc,
      ]);

      expect(crypto.decryptBuffer(v1Payload).equals(plain)).toBe(true);

      const legacyPlain = Buffer.from('unencrypted-historical-bytes');
      expect(crypto.decryptBuffer(legacyPlain).equals(legacyPlain)).toBe(true);
    });

    it('strips EXIF/GPS metadata on normalization and validates image magic bytes', async () => {
      const crypto = new IdentityCryptoService(makeConfig());

      const withExif = await sharp({
        create: {
          width: 800,
          height: 500,
          channels: 3,
          background: { r: 220, g: 210, b: 195 },
        },
      })
        .jpeg({ quality: 85 })
        .withMetadata({
          exif: {
            IFD0: {
              Make: 'SecretCameraMaker',
              Software: 'SensitiveGPSApp',
            },
          },
        })
        .toBuffer();

      const beforeMeta = await sharp(withExif).metadata();
      expect(beforeMeta.exif).toBeDefined();

      const normalized = await crypto.stripExifAndNormalize(
        withExif,
        'image/jpeg',
      );
      const afterMeta = await sharp(normalized.buffer).metadata();
      expect(afterMeta.exif).toBeUndefined();
      expect(normalized.mimeType).toBe('image/jpeg');
      expect(normalized.sha256).toHaveLength(64);
    });

    it('masks CCCD numbers, computes keyed HMAC fingerprints, and fails fast in production without key', () => {
      const prodCrypto = new IdentityCryptoService(
        makeConfig({ NODE_ENV: 'production', IDENTITY_MASTER_KEY: '' }),
      );
      expect(() => prodCrypto.generateDek()).toThrow(
        'IDENTITY_MASTER_KEY is required in production/staging environments',
      );

      const devCrypto = new IdentityCryptoService(makeConfig());
      expect(devCrypto.maskIdNumber('046099001234')).toBe('046******234');
      expect(devCrypto.maskIdNumber('12345')).toBe('******');
      const fp1 = devCrypto.computeIdentityFingerprint('046099001234');
      const fp2 = devCrypto.computeIdentityFingerprint(' 046099001234 ');
      expect(fp1.value).toBe(fp2.value);
      expect(fp1.value).toHaveLength(64);

      // Legacy TAGO_ENC_V1 decryption must fail closed in production without secret
      const prodLegacyCrypto = new IdentityCryptoService(
        makeConfig({
          NODE_ENV: 'production',
          IDENTITY_FINGERPRINT_SECRET: '',
          JWT_SECRET: '',
        }),
      );
      const fakeV1 = Buffer.concat([
        Buffer.from('TAGO_ENC_V1:'),
        randomBytes(12),
        randomBytes(16),
        Buffer.from('ciphertext'),
      ]);
      expect(() => prodLegacyCrypto.decryptBuffer(fakeV1)).toThrow(
        'IDENTITY_FINGERPRINT_SECRET or JWT_SECRET is required',
      );
    });
  });

  describe('IdentityWatermarkService', () => {
    it('renders SVG watermark safely even with XML special characters in viewerLabel', async () => {
      const watermark = new IdentityWatermarkService();
      const baseJpeg = await sharp({
        create: {
          width: 640,
          height: 400,
          channels: 3,
          background: { r: 240, g: 240, b: 240 },
        },
      })
        .jpeg()
        .toBuffer();

      const stamped = await watermark.applyWatermark(baseJpeg, {
        viewerLabel: 'SHOP <Huế & Co> "Admin" \'Verify\'',
        contextLabel: 'BOOKING #TH-9988',
        viewedAt: new Date('2026-12-04T09:00:00Z'),
      });

      const meta = await sharp(stamped).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBeGreaterThanOrEqual(800);
      expect(stamped.equals(baseJpeg)).toBe(false);
    }, 15000);

    it('upscales small CCCD images (<320px) before watermarking and fails closed on corrupt input', async () => {
      const watermark = new IdentityWatermarkService();
      const tinyJpeg = await sharp({
        create: {
          width: 280,
          height: 180,
          channels: 3,
          background: { r: 245, g: 245, b: 245 },
        },
      })
        .jpeg()
        .toBuffer();

      const stamped = await watermark.applyWatermark(tinyJpeg, {
        viewerLabel: 'OWNER khach@test.vn',
        contextLabel: 'TH-SMALL',
      });
      const meta = await sharp(stamped).metadata();
      expect(meta.format).toBe('jpeg');
      expect(meta.width).toBeGreaterThanOrEqual(800);
      expect(stamped.equals(tinyJpeg)).toBe(false);

      // Fail-closed: corrupt image must throw instead of returning unwatermarked buffer
      await expect(
        watermark.applyWatermark(Buffer.from('not-an-image'), {
          viewerLabel: 'OWNER khach@test.vn',
          contextLabel: 'TH-CORRUPT',
        }),
      ).rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('IdentityAuditService (SHA-256 Hash Chain)', () => {
    it('builds verifiable SHA-256 hash chain, strips sensitive keys, and detects tampering', async () => {
      const store: Array<Record<string, any>> = [];
      const auditModelMock = {
        findOne: jest.fn(() => {
          const last = store.length ? store[store.length - 1] : null;
          return makeQuery(last);
        }),
        create: jest.fn(async (doc: Record<string, any>) => {
          const saved = { _id: new Types.ObjectId(), ...doc };
          store.push(saved);
          return saved;
        }),
        find: jest.fn(() => makeQuery([...store])),
      };

      const auditService = new IdentityAuditService(auditModelMock as any);

      const docId = new Types.ObjectId();
      await auditService.record({
        documentId: docId,
        actorUserId: new Types.ObjectId(),
        actorRole: 'CUSTOMER',
        action: IdentityAuditAction.Uploaded,
        purpose: IdentityPurpose.BookingHandover,
        contextId: 'booking-1',
        metadata: { idNumber: '046099001234', safeFlag: true },
      });
      await auditService.record({
        documentId: docId,
        actorUserId: new Types.ObjectId(),
        actorRole: 'PROVIDER',
        action: IdentityAuditAction.ViewGranted,
        purpose: IdentityPurpose.BookingHandover,
        contextId: 'booking-1',
        side: 'front',
        watermarkApplied: true,
      });
      await auditService.record({
        documentId: docId,
        actorUserId: new Types.ObjectId(),
        actorRole: 'ADMIN',
        action: IdentityAuditAction.ViewDenied,
        purpose: IdentityPurpose.BookingHandover,
        contextId: 'booking-1',
        denialReason: 'ADMIN_BREAK_GLASS_REASON_REQUIRED',
      });

      expect(store[0].metadata).toEqual({ safeFlag: true });
      expect(store[0].prevHash).toBe('GENESIS');
      expect(store[1].prevHash).toBe(store[0].entryHash);
      expect(store[2].prevHash).toBe(store[1].entryHash);

      const intact = await auditService.verifyChain(100);
      expect(intact.valid).toBe(true);
      expect(intact.checkedCount).toBe(3);

      // Tamper with middle audit log entry
      store[1].action = IdentityAuditAction.PurgedAuto;
      const tampered = await auditService.verifyChain(100);
      expect(tampered.valid).toBe(false);
      expect(tampered.brokenAtId).toBe(store[1]._id.toString());
    });
  });

  describe('IdentityService PBAC & IdentityRetentionScheduler', () => {
    function buildIdentityTestRig() {
      const config = makeConfig();
      const cryptoService = new IdentityCryptoService(config);
      const watermarkService = new IdentityWatermarkService();
      const ocrService = {
        analyzeCccdImage: jest.fn(),
      } as unknown as IdentityOcrService;
      const auditService = {
        record: jest.fn().mockResolvedValue(null),
        listForDocument: jest.fn().mockResolvedValue([]),
        getAdminStats: jest.fn().mockResolvedValue({
          totalLogs: 12,
          viewGrantedCount: 5,
          viewDeniedCount: 2,
          last24hDeniedCount: 1,
          purgedAutoCount: 1,
          purgedByUserCount: 0,
        }),
      } as unknown as IdentityAuditService;
      const privateStorage = {
        uploadPrivateFile: jest.fn().mockResolvedValue(undefined),
        readPrivateFile: jest.fn(),
        deletePrivateFile: jest.fn().mockResolvedValue(undefined),
      };

      const identityModel: any = jest.fn();
      identityModel.findById = jest.fn();
      identityModel.findOne = jest.fn();
      identityModel.find = jest.fn();
      identityModel.countDocuments = jest.fn().mockResolvedValue(0);
      identityModel.updateOne = jest.fn(() => makeQuery(null));

      const bookingModel: any = {
        findById: jest.fn(),
        updateOne: jest.fn(() => makeQuery(null)),
      };
      const providerModel: any = {
        findOne: jest.fn(),
      };
      const verificationModel: any = {
        findById: jest.fn(),
        updateOne: jest.fn(() => makeQuery(null)),
      };
      const bookingItemModel: any = {
        findOne: jest.fn(() => makeQuery({ _id: new Types.ObjectId() })),
      };
      const userModel: any = {
        findById: jest.fn(() =>
          makeQuery({ profile: { fullName: 'Nguyễn Văn A' } }),
        ),
      };

      const service = new IdentityService(
        identityModel,
        bookingModel,
        providerModel,
        verificationModel,
        privateStorage as any,
        config,
        cryptoService,
        watermarkService,
        ocrService,
        auditService,
        bookingItemModel,
        userModel,
      );

      const scheduler = new IdentityRetentionScheduler(
        identityModel,
        bookingModel,
        verificationModel,
        service,
        auditService,
      );

      return {
        service,
        scheduler,
        identityModel,
        bookingModel,
        providerModel,
        verificationModel,
        bookingItemModel,
        userModel,
        privateStorage,
        auditService,
        ocrService,
      };
    }

    it('denies unauthorized viewers, cancelled booking providers, and admin requests without break-glass reason', async () => {
      const rig = buildIdentityTestRig();
      const docId = new Types.ObjectId();
      const ownerId = new Types.ObjectId();
      const providerOwnerId = new Types.ObjectId();
      const providerDocId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();
      const strangerId = new Types.ObjectId();

      rig.identityModel.findById.mockReturnValue(
        makeQuery({
          _id: docId,
          ownerUserId: ownerId,
          purpose: IdentityPurpose.BookingHandover,
          contextId: bookingId.toString(),
          retention: { status: IdentityRetentionStatus.Active },
          front: { bucket: 'identity-vault-private', storageKey: 'front.enc' },
        }),
      );

      // 1) Stranger actor -> 403 + VIEW_DENIED
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          customerId: ownerId,
          providerIds: [providerDocId],
          status: BookingStatus.PickupPending,
        }),
      );
      rig.providerModel.findOne.mockReturnValue(makeQuery(null));

      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: strangerId.toString(), email: 'stranger@test.vn', roles: ['USER'] } as any,
          {},
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: IdentityAuditAction.ViewDenied,
          denialReason: 'UNAUTHORIZED_ACTOR',
        }),
      );

      // 2) Provider on CANCELLED booking -> 403 + BOOKING_CANCELLED_NO_ACCESS
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          customerId: ownerId,
          providerIds: [providerDocId],
          status: BookingStatus.Cancelled,
        }),
      );
      rig.providerModel.findOne.mockReturnValue(
        makeQuery({ _id: providerDocId, businessName: 'TiệmHuế' }),
      );

      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: providerOwnerId.toString(), email: 'shop@test.vn', roles: ['PROVIDER'] } as any,
          {},
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          denialReason: 'BOOKING_CANCELLED_NO_ACCESS',
        }),
      );

      // 3) Admin missing reason -> 400 + ADMIN_BREAK_GLASS_REASON_REQUIRED
      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: new Types.ObjectId().toString(), email: 'admin@test.vn', roles: ['ADMIN'] } as any,
          { reason: '', requireAdminReason: true },
          {},
        ),
      ).rejects.toThrow(BadRequestException);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          denialReason: 'ADMIN_BREAK_GLASS_REASON_REQUIRED',
        }),
      );

      // 4) Purged document -> 410 Gone
      rig.identityModel.findById.mockReturnValue(
        makeQuery({
          _id: docId,
          ownerUserId: ownerId,
          purpose: IdentityPurpose.BookingHandover,
          contextId: bookingId.toString(),
          retention: { status: IdentityRetentionStatus.Purged },
        }),
      );
      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
          {},
          {},
        ),
      ).rejects.toThrow(GoneException);
    });

    it('blocks early erasure under LEGAL_HOLD and performs crypto-shredding after booking completion', async () => {
      const rig = buildIdentityTestRig();
      const docId = new Types.ObjectId();
      const ownerId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();

      const legalHoldDoc: any = {
        _id: docId,
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId.toString(),
        retention: { status: IdentityRetentionStatus.LegalHold },
      };
      rig.identityModel.findById.mockReturnValue(makeQuery(legalHoldDoc));

      await expect(
        rig.service.purgeByOwner(
          docId.toString(),
          { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
          {},
        ),
      ).rejects.toThrow(ConflictException);

      // Now mark active & completed -> purgeByOwner succeeds and shreds DEK + files
      const activeDoc: any = {
        _id: docId,
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId.toString(),
        front: { bucket: 'identity-vault-private', storageKey: 'b/front.enc' },
        back: { bucket: 'identity-vault-private', storageKey: 'b/back.enc' },
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'wrapped-dek' },
        extracted: { idNumberEncrypted: 'enc-num', idNumberMasked: '046******234' },
        retention: { status: IdentityRetentionStatus.Active },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };
      rig.identityModel.findById.mockReturnValue(makeQuery(activeDoc));
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({ status: BookingStatus.Completed }),
      );

      const result = await rig.service.purgeByOwner(
        docId.toString(),
        { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
        {},
      );

      expect(result.success).toBe(true);
      expect(rig.privateStorage.deletePrivateFile).toHaveBeenCalledTimes(2);
      expect(activeDoc.front).toBeNull();
      expect(activeDoc.back).toBeNull();
      expect(activeDoc.encryption.encryptedDek).toBeNull();
      expect(activeDoc.extracted.idNumberEncrypted).toBeNull();
      expect(activeDoc.extracted.idNumberMasked).toBe('046******234');
      expect(activeDoc.retention.status).toBe(IdentityRetentionStatus.Purged);
    });

    it('sweeps 24h completed bookings, freezes disputed bookings under LEGAL_HOLD, and purges 72h approved KYC records', async () => {
      const rig = buildIdentityTestRig();
      const now = Date.now();
      const old25h = new Date(now - 25 * 60 * 60 * 1000);
      const old73h = new Date(now - 73 * 60 * 60 * 1000);

      const bookingDisputeId = new Types.ObjectId();
      const bookingExpiredId = new Types.ObjectId();
      const kycExpiredId = new Types.ObjectId();

      const disputeDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: new Types.ObjectId(),
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingDisputeId.toString(),
        retention: { status: IdentityRetentionStatus.Active, expiresAt: old25h },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };
      const expiredBookingDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: new Types.ObjectId(),
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingExpiredId.toString(),
        front: { bucket: 'identity-vault-private', storageKey: 'expired-bk.enc' },
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'dek' },
        extracted: { idNumberEncrypted: 'enc', idNumberMasked: '046******111' },
        retention: { status: IdentityRetentionStatus.Active, expiresAt: old25h },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };
      const expiredKycDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: new Types.ObjectId(),
        purpose: IdentityPurpose.ProviderKyc,
        contextId: kycExpiredId.toString(),
        front: { bucket: 'identity-vault-private', storageKey: 'expired-kyc.enc' },
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'dek' },
        extracted: { idNumberEncrypted: 'enc', idNumberMasked: '046******999' },
        retention: { status: IdentityRetentionStatus.Active, expiresAt: old73h },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };

      rig.identityModel.find.mockReturnValue(
        makeQuery([disputeDoc, expiredBookingDoc, expiredKycDoc]),
      );

      rig.bookingModel.findById.mockImplementation((id: string) => {
        if (id === bookingDisputeId.toString()) {
          return makeQuery({ status: BookingStatus.Disputed, updatedAt: new Date() });
        }
        return makeQuery({ status: BookingStatus.Completed, updatedAt: old25h });
      });

      rig.verificationModel.findById.mockReturnValue(
        makeQuery({
          status: VerificationStatus.Approved,
          review: { reviewedAt: old73h },
        }),
      );

      const stats = await rig.scheduler.runRetentionSweep();
      expect(stats).toEqual({ checked: 3, purgedCount: 2, legalHoldCount: 1 });
      expect(disputeDoc.retention.status).toBe(IdentityRetentionStatus.LegalHold);
      expect(expiredBookingDoc.retention.status).toBe(IdentityRetentionStatus.Purged);
      expect(expiredKycDoc.retention.status).toBe(IdentityRetentionStatus.Purged);
    });

    it('applies dynamic watermark even on CUSTOMER owner self-view and logs watermarkApplied=true', async () => {
      const rig = buildIdentityTestRig();
      const crypto = new IdentityCryptoService(makeConfig());
      const { dek, keyId, encryptedDek } = crypto.generateDek();
      const baseJpeg = await sharp({
        create: {
          width: 640,
          height: 400,
          channels: 3,
          background: { r: 235, g: 235, b: 235 },
        },
      })
        .jpeg()
        .toBuffer();
      const encryptedBuf = crypto.encryptBufferWithDek(baseJpeg, dek);

      const docId = new Types.ObjectId();
      const ownerId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();

      rig.identityModel.findById.mockReturnValue(
        makeQuery({
          _id: docId,
          ownerUserId: ownerId,
          purpose: IdentityPurpose.BookingHandover,
          contextId: bookingId.toString(),
          contextCode: 'TH-777',
          front: {
            bucket: 'identity-vault-private',
            storageKey: 'front.enc',
            mimeType: 'image/jpeg',
          },
          encryption: { algorithm: 'AES-256-GCM', keyId, encryptedDek },
          retention: { status: IdentityRetentionStatus.Active },
        }),
      );
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          customerId: ownerId,
          providerIds: [],
          status: BookingStatus.PickupPending,
        }),
      );
      rig.privateStorage.readPrivateFile.mockResolvedValue(
        Readable.from([encryptedBuf]),
      );

      const streamed = await rig.service.streamSecureImageByDocumentId(
        docId.toString(),
        'front',
        { sub: ownerId.toString(), email: 'khach@test.vn', roles: ['USER'] } as any,
        {},
        {},
      );

      expect(streamed.mimeType).toBe('image/jpeg');
      expect(streamed.buffer.equals(baseJpeg)).toBe(false);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          actorRole: 'CUSTOMER',
          action: IdentityAuditAction.ViewGranted,
          watermarkApplied: true,
        }),
      );
    });

    it('returns sanitized admin overview and document metadata without leaking encrypted keys', async () => {
      const rig = buildIdentityTestRig();
      rig.identityModel.countDocuments
        .mockResolvedValueOnce(5) // total
        .mockResolvedValueOnce(3) // active
        .mockResolvedValueOnce(1) // legalHold
        .mockResolvedValueOnce(1) // purged
        .mockResolvedValueOnce(4) // booking
        .mockResolvedValueOnce(1); // kyc

      const overview = await rig.service.adminGetOverview();
      expect(overview.documents).toEqual({
        total: 5,
        active: 3,
        legalHold: 1,
        purged: 1,
        bookingHandover: 4,
        providerKyc: 1,
      });
      expect(overview.audit.viewDeniedCount).toBe(2);
      expect(overview.policy.bookingRetentionHours).toBe(24);
      expect(overview.policy.kycRetentionHours).toBe(72);

      const listDocId = new Types.ObjectId();
      rig.identityModel.find.mockReturnValue(
        makeQuery([
          {
            _id: listDocId,
            purpose: IdentityPurpose.BookingHandover,
            contextId: 'booking-123',
            contextCode: 'TH-123',
            extracted: { fullName: 'NGUYEN AN', idNumberMasked: '046******890' },
            encryption: { algorithm: 'AES-256-GCM', keyId: 'v1' },
            front: { storageKey: 'f.enc' },
            retention: { status: IdentityRetentionStatus.Active },
            consent: { accepted: true, version: 'nd13-2023-identity-v1' },
          },
        ]),
      );
      rig.identityModel.countDocuments.mockResolvedValueOnce(1);

      const list = await rig.service.adminListDocuments({ purpose: 'ALL' });
      expect(list.total).toBe(1);
      expect(list.items[0].idNumberMasked).toBe('046******890');
      expect((list.items[0] as any).encryptedDek).toBeUndefined();
      expect((list.items[0] as any).idNumberEncrypted).toBeUndefined();
    });

    it('enforces COMBO rental-only provider isolation and strict handover view window', async () => {
      const rig = buildIdentityTestRig();
      const docId = new Types.ObjectId();
      const ownerId = new Types.ObjectId();
      const photoProviderUserId = new Types.ObjectId();
      const photoProviderId = new Types.ObjectId();
      const rentalProviderUserId = new Types.ObjectId();
      const rentalProviderId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();

      rig.identityModel.findById.mockReturnValue(
        makeQuery({
          _id: docId,
          ownerUserId: ownerId,
          purpose: IdentityPurpose.BookingHandover,
          contextId: bookingId.toString(),
          retention: { status: IdentityRetentionStatus.Active },
          front: { bucket: 'identity-vault-private', storageKey: 'front.enc' },
        }),
      );

      // 1) Photography-only provider in a COMBO booking must be denied (no Product item)
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          customerId: ownerId,
          providerIds: [photoProviderId, rentalProviderId],
          status: BookingStatus.PickupPending,
        }),
      );
      rig.providerModel.findOne.mockReturnValue(
        makeQuery({ _id: photoProviderId, businessName: 'Studio Ảnh Huế' }),
      );
      rig.bookingItemModel.findOne.mockReturnValue(makeQuery(null));

      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: photoProviderUserId.toString(), email: 'photo@test.vn', roles: ['PROVIDER'] } as any,
          {},
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      // 2) AoDai rental provider before handover window (CONFIRMED / PENDING_PAYMENT) must be denied
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          customerId: ownerId,
          providerIds: [rentalProviderId],
          status: BookingStatus.Confirmed,
        }),
      );
      rig.providerModel.findOne.mockReturnValue(
        makeQuery({ _id: rentalProviderId, businessName: 'Tiệm Áo Dài Huế' }),
      );
      rig.bookingItemModel.findOne.mockReturnValue(
        makeQuery({ _id: new Types.ObjectId() }),
      );

      await expect(
        rig.service.streamSecureImageByDocumentId(
          docId.toString(),
          'front',
          { sub: rentalProviderUserId.toString(), email: 'shop@test.vn', roles: ['PROVIDER'] } as any,
          {},
          {},
        ),
      ).rejects.toThrow(ForbiddenException);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          denialReason: 'BOOKING_NOT_IN_HANDOVER_WINDOW',
        }),
      );
    });

    it('blocks upload on terminal bookings, prevents provider overwrite of customer CCCD, and deletes superseded MinIO files', async () => {
      const rig = buildIdentityTestRig();
      const ownerId = new Types.ObjectId();
      const providerUserId = new Types.ObjectId();
      const providerId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();

      const validJpeg = await sharp({
        create: {
          width: 400,
          height: 260,
          channels: 3,
          background: { r: 230, g: 230, b: 230 },
        },
      })
        .jpeg()
        .toBuffer();

      (rig.ocrService.analyzeCccdImage as jest.Mock).mockResolvedValue({
        ocrStatus: 'NEEDS_MANUAL_REVIEW',
        confidence: null,
        detectedIdNumber: null,
        detectedFullName: null,
        warnings: ['OCR_SERVICE_UNAVAILABLE'],
      });

      // 1) Upload denied on COMPLETED booking
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          bookingCode: 'TH-DONE',
          customerId: ownerId,
          providerIds: [providerId],
          status: BookingStatus.Completed,
        }),
      );
      rig.identityModel.findOne.mockReturnValue(makeQuery(null));
      rig.identityModel.create = jest.fn(async (payload: any) => ({
        _id: new Types.ObjectId(),
        ...payload,
      }));

      await expect(
        rig.service.upsertBookingHandoverDocument(
          bookingId.toString(),
          { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
          { frontBuffer: validJpeg, frontMimeType: 'image/jpeg' },
          { consentAccepted: true },
          {},
        ),
      ).rejects.toThrow(BadRequestException);

      // 2) Provider cannot overwrite active CCCD already uploaded by CUSTOMER
      const existingDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: bookingId.toString(),
        capturedByRole: 'CUSTOMER',
        front: {
          bucket: 'identity-vault-private',
          storageKey: 'identity/booking-handover/old_front.enc',
          mimeType: 'image/jpeg',
        },
        back: null,
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: null },
        extracted: {},
        retention: { status: IdentityRetentionStatus.Active },
        set: jest.fn(function (this: any, payload: any) {
          Object.assign(this, payload);
        }),
        save: jest.fn().mockResolvedValue(undefined),
      };

      rig.bookingModel.findById.mockReturnValue(
        makeQuery({
          _id: bookingId,
          bookingCode: 'TH-ACTIVE',
          customerId: ownerId,
          providerIds: [providerId],
          status: BookingStatus.PickupPending,
        }),
      );
      rig.providerModel.findOne.mockReturnValue(
        makeQuery({ _id: providerId, businessName: 'Shop Huế' }),
      );
      rig.identityModel.findOne.mockReturnValue(makeQuery(existingDoc));

      await expect(
        rig.service.upsertBookingHandoverDocument(
          bookingId.toString(),
          { sub: providerUserId.toString(), email: 'shop@test.vn', roles: ['PROVIDER'] } as any,
          { frontBuffer: validJpeg, frontMimeType: 'image/jpeg' },
          { consentAccepted: true },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      // 3) Customer re-uploading deletes old MinIO object and never writes storageKey to booking snapshot
      await rig.service.upsertBookingHandoverDocument(
        bookingId.toString(),
        { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
        { frontBuffer: validJpeg, frontMimeType: 'image/jpeg' },
        { consentAccepted: true },
        {},
      );

      expect(rig.privateStorage.deletePrivateFile).toHaveBeenCalledWith(
        'identity-vault-private',
        'identity/booking-handover/old_front.enc',
      );
      expect(rig.bookingModel.updateOne).toHaveBeenCalledWith(
        { _id: bookingId },
        expect.objectContaining({
          $set: expect.objectContaining({
            customerIdentityCard: expect.objectContaining({
              hasIdentityCard: true,
              hasFrontImage: true,
              frontImage: null,
              backImage: null,
              idNumber: null,
            }),
          }),
        }),
      );
    });

    it('physically deletes ALL historical KYC versions from MinIO on purgeDocument and immediately syncs lifecycle status', async () => {
      const rig = buildIdentityTestRig();
      const verificationId = new Types.ObjectId();
      const kycDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: new Types.ObjectId(),
        purpose: IdentityPurpose.ProviderKyc,
        contextId: verificationId.toString(),
        front: { bucket: 'kyc-bucket', storageKey: 'kyc/front_v2.enc' },
        back: { bucket: 'kyc-bucket', storageKey: 'kyc/back_v2.enc' },
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'dek' },
        extracted: { idNumberEncrypted: 'enc' },
        retention: { status: IdentityRetentionStatus.Active },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };

      rig.verificationModel.findById.mockReturnValue(
        makeQuery({
          _id: verificationId,
          documents: [
            {
              documentType: ProviderDocumentType.IdentityCardFront,
              versions: [
                { bucket: 'kyc-bucket', storageKey: 'kyc/front_v1.enc' },
                { bucket: 'kyc-bucket', storageKey: 'kyc/front_v2.enc' },
              ],
            },
            {
              documentType: ProviderDocumentType.IdentityCardBack,
              versions: [
                { bucket: 'kyc-bucket', storageKey: 'kyc/back_v1.enc' },
                { bucket: 'kyc-bucket', storageKey: 'kyc/back_v2.enc' },
              ],
            },
          ],
        }),
      );

      await rig.service.purgeDocument(
        kycDoc,
        { actorRole: 'SYSTEM' },
        'AUTO_72H_KYC',
      );

      expect(rig.privateStorage.deletePrivateFile).toHaveBeenCalledTimes(4);
      expect(rig.privateStorage.deletePrivateFile).toHaveBeenCalledWith(
        'kyc-bucket',
        'kyc/front_v1.enc',
      );
      expect(rig.privateStorage.deletePrivateFile).toHaveBeenCalledWith(
        'kyc-bucket',
        'kyc/back_v1.enc',
      );

      // Immediate lifecycle sync: DISPUTED -> LEGAL_HOLD -> COMPLETED -> 24h expiresAt + LEGAL_HOLD_RELEASED
      const bookingDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: new Types.ObjectId(),
        purpose: IdentityPurpose.BookingHandover,
        contextId: new Types.ObjectId().toString(),
        retention: { status: IdentityRetentionStatus.Active, expiresAt: null },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };
      rig.identityModel.findOne.mockReturnValue(makeQuery(bookingDoc));

      await rig.service.syncBookingLifecycleStatus(
        bookingDoc.contextId,
        BookingStatus.Disputed,
      );
      expect(bookingDoc.retention.status).toBe(IdentityRetentionStatus.LegalHold);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: IdentityAuditAction.LegalHoldApplied,
        }),
      );

      await rig.service.syncBookingLifecycleStatus(
        bookingDoc.contextId,
        BookingStatus.Completed,
      );
      expect(bookingDoc.retention.status).toBe(IdentityRetentionStatus.Active);
      expect(bookingDoc.retention.expiresAt).toBeInstanceOf(Date);
      expect(rig.auditService.record).toHaveBeenCalledWith(
        expect.objectContaining({
          action: IdentityAuditAction.LegalHoldReleased,
        }),
      );
    });

    it('allows early owner purge and 24h auto-purge for REFUNDED bookings and paginates beyond 200 records', async () => {
      const rig = buildIdentityTestRig();
      const ownerId = new Types.ObjectId();
      const refundedBookingId = new Types.ObjectId();

      const refundedDoc: any = {
        _id: new Types.ObjectId(),
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: refundedBookingId.toString(),
        front: { bucket: 'identity-vault-private', storageKey: 'refund/f.enc' },
        back: null,
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'dek' },
        extracted: { idNumberEncrypted: 'enc', idNumberMasked: '046******777' },
        retention: { status: IdentityRetentionStatus.Active },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };
      rig.identityModel.findById.mockReturnValue(makeQuery(refundedDoc));
      rig.bookingModel.findById.mockReturnValue(
        makeQuery({ status: BookingStatus.Refunded }),
      );

      const earlyPurge = await rig.service.purgeByOwner(
        refundedDoc._id.toString(),
        { sub: ownerId.toString(), email: 'owner@test.vn', roles: ['USER'] } as any,
        {},
      );
      expect(earlyPurge.success).toBe(true);
      expect(refundedDoc.retention.status).toBe(IdentityRetentionStatus.Purged);

      // Pagination across > 200 docs: batch 1 has 200 active in-progress bookings, batch 2 has 1 expired REFUNDED booking
      const old26h = new Date(Date.now() - 26 * 60 * 60 * 1000);
      const activeBookingId = new Types.ObjectId();
      const expiredRefundBookingId = new Types.ObjectId();

      const batch1 = Array.from({ length: 200 }, () => ({
        _id: new Types.ObjectId(),
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: activeBookingId.toString(),
        retention: { status: IdentityRetentionStatus.Active, expiresAt: null },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      }));
      const batch2Expired: any = {
        _id: new Types.ObjectId(),
        ownerUserId: ownerId,
        purpose: IdentityPurpose.BookingHandover,
        contextId: expiredRefundBookingId.toString(),
        front: { bucket: 'identity-vault-private', storageKey: 'refund201/f.enc' },
        encryption: { algorithm: 'AES-256-GCM', keyId: 'v1', encryptedDek: 'dek' },
        extracted: { idNumberEncrypted: 'enc' },
        retention: { status: IdentityRetentionStatus.Active, expiresAt: old26h },
        markModified: jest.fn(),
        save: jest.fn().mockResolvedValue(undefined),
      };

      rig.identityModel.find
        .mockReturnValueOnce(makeQuery(batch1))
        .mockReturnValueOnce(makeQuery([batch2Expired]));

      rig.bookingModel.findById.mockImplementation((id: string) => {
        if (id === expiredRefundBookingId.toString()) {
          return makeQuery({
            status: BookingStatus.PartiallyRefunded,
            updatedAt: old26h,
          });
        }
        return makeQuery({ status: BookingStatus.PickedUp, updatedAt: new Date() });
      });

      const sweep = await rig.scheduler.runRetentionSweep();
      expect(sweep).toEqual({ checked: 201, purgedCount: 1, legalHoldCount: 0 });
      expect(batch2Expired.retention.status).toBe(IdentityRetentionStatus.Purged);
    });

    it('blocks PROVIDER initial CCCD upload (Zero-Storage), compares OCR against approved proxy name, and resets counter verification on re-upload', async () => {
      const rig = buildIdentityTestRig();
      const ownerId = new Types.ObjectId();
      const providerUserId = new Types.ObjectId();
      const providerId = new Types.ObjectId();
      const bookingId = new Types.ObjectId();

      const validJpeg = await sharp({
        create: {
          width: 400,
          height: 260,
          channels: 3,
          background: { r: 225, g: 225, b: 225 },
        },
      })
        .jpeg()
        .toBuffer();

      (rig.ocrService.analyzeCccdImage as jest.Mock).mockResolvedValue({
        ocrStatus: 'OCR_PASSED',
        confidence: 0.94,
        detectedIdNumber: '046095001234',
        detectedFullName: 'NGUYEN VAN CHONG',
        warnings: [],
      });

      const bookingRecord: any = {
        _id: bookingId,
        bookingCode: 'TH-PROXY',
        customerId: ownerId,
        providerIds: [providerId],
        status: BookingStatus.PickupPending,
        contactInfo: { fullName: 'Tran Thi Vo' },
        pickupAuthorization: {
          mode: 'PROXY',
          status: 'APPROVED',
          proxyFullName: 'Nguyen Van Chong',
          proxyPhone: '0905123456',
        },
        identityReuploadRequest: {
          status: 'PENDING',
          reasonCode: 'PROXY_CCCD_REQUIRED',
          reason: 'Tải CCCD người nhận hộ',
        },
        identityCounterVerification: {
          verified: true,
          verifiedAt: new Date(),
        },
      };

      rig.bookingModel.findById.mockReturnValue(makeQuery(bookingRecord));
      rig.providerModel.findOne.mockReturnValue(
        makeQuery({ _id: providerId, businessName: 'Tiệm Áo Dài Huế' }),
      );
      rig.identityModel.findOne.mockReturnValue(makeQuery(null));
      rig.identityModel.create = jest.fn(async (payload: any) => ({
        _id: new Types.ObjectId(),
        ...payload,
      }));

      // 1) PROVIDER blocked even when customer has NOT uploaded any CCCD yet
      await expect(
        rig.service.upsertBookingHandoverDocument(
          bookingId.toString(),
          { sub: providerUserId.toString(), email: 'shop@test.vn', roles: ['PROVIDER'] } as any,
          { frontBuffer: validJpeg, frontMimeType: 'image/jpeg' },
          { consentAccepted: true },
          {},
        ),
      ).rejects.toThrow(ForbiddenException);

      // 2) CUSTOMER uploads proxy CCCD -> OCR receives proxyFullName, resolves reupload, resets counter verification
      const summary = await rig.service.upsertBookingHandoverDocument(
        bookingId.toString(),
        { sub: ownerId.toString(), email: 'vo@test.vn', roles: ['USER'] } as any,
        { frontBuffer: validJpeg, frontMimeType: 'image/jpeg' },
        { consentAccepted: true },
        {},
      );

      expect(rig.ocrService.analyzeCccdImage).toHaveBeenCalledWith(
        expect.any(Buffer),
        expect.objectContaining({
          side: 'front',
          expectedFullName: 'Tran Thi Vo',
        }),
      );
      expect(rig.bookingModel.updateOne).toHaveBeenCalledWith(
        { _id: bookingId },
        expect.objectContaining({
          $set: expect.objectContaining({
            identityReuploadRequest: expect.objectContaining({ status: 'RESOLVED' }),
            identityCounterVerification: expect.objectContaining({ verified: false }),
          }),
        }),
      );
      expect(summary.expectedRecipientMode).toBe('PROXY');
      expect(summary.expectedRecipientName).toBe('Nguyen Van Chong');
      expect(summary.identityReuploadRequest?.status).toBe('RESOLVED');
      expect(summary.identityCounterVerification?.verified).toBe(false);
    });
  });

  describe('BookingsService.customerConfirmPickup CCCD enforcement', () => {
    it('blocks rental pickup when identityService reports missing CCCD and allows once verified', async () => {
      const bookingId = new Types.ObjectId();
      const customerId = new Types.ObjectId();

      const bookingDoc: any = {
        _id: bookingId,
        bookingCode: 'TH-2026',
        customerId,
        status: BookingStatus.PickupPending,
        statusTimeline: [],
        handoverPhotos: [],
        providerIds: [],
        save: jest.fn().mockResolvedValue(undefined),
      };

      const rentalItems = [
        {
          _id: new Types.ObjectId(),
          itemType: BookingItemType.Product,
          rentalFulfillment: {
            status: RentalFulfillmentStatus.ReadyForPickup,
            pickupEvidence: { files: ['handover-photo-1.jpg'] },
          },
        },
      ];

      const identityServiceMock = {
        hasValidBookingIdentity: jest.fn(),
      };

      const svc = Object.create(BookingsService.prototype) as any;
      Object.assign(svc, {
        allowEarlyRentalPickup: () => true,
        bookingModel: {
          findById: jest.fn().mockResolvedValue(bookingDoc),
          db: undefined,
        },
        bookingItemModel: {
          find: jest.fn().mockResolvedValue(rentalItems),
          updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
        },
        inventoryReservationModel: {
          find: jest.fn().mockResolvedValue([]),
        },
        inventoryItemModel: {
          updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
        },
        identityService: identityServiceMock,
        notifyRentalPriceMilestones: jest.fn().mockResolvedValue(undefined),
        getBookingStakeholderUserIds: jest.fn().mockResolvedValue([]),
        notificationsService: { emitBookingUpdate: jest.fn() },
      });

      identityServiceMock.hasValidBookingIdentity.mockResolvedValueOnce(false);
      await expect(
        svc.customerConfirmPickup(bookingId.toString(), customerId.toString()),
      ).rejects.toThrow(BadRequestException);

      // Missing mandatory shop counter-verification -> blocked
      identityServiceMock.hasValidBookingIdentity.mockResolvedValueOnce(true);
      await expect(
        svc.customerConfirmPickup(bookingId.toString(), customerId.toString()),
      ).rejects.toThrow('đối chiếu CCCD bản gốc');

      // Pending re-upload request -> blocked even if previously verified
      bookingDoc.identityCounterVerification = { verified: true };
      bookingDoc.identityReuploadRequest = { status: 'PENDING', reason: 'Ảnh mờ' };
      await expect(
        svc.customerConfirmPickup(bookingId.toString(), customerId.toString()),
      ).rejects.toThrow('tải lại ảnh CCCD');
      bookingDoc.identityReuploadRequest = { status: 'RESOLVED' };

      // Pending provider proxy request -> blocked
      bookingDoc.pickupAuthorization = {
        mode: 'PROXY',
        status: 'REQUESTED_BY_PROVIDER',
        proxyFullName: 'Nguyễn Văn B',
      };
      await expect(
        svc.customerConfirmPickup(bookingId.toString(), customerId.toString()),
      ).rejects.toThrow('người nhận hộ');

      // Rejected proxy request -> blocked
      bookingDoc.pickupAuthorization = {
        mode: 'PROXY',
        status: 'REJECTED',
        proxyFullName: 'Nguyễn Văn B',
      };
      await expect(
        svc.customerConfirmPickup(bookingId.toString(), customerId.toString()),
      ).rejects.toThrow('từ chối yêu cầu nhận hộ');

      // Approved proxy + valid CCCD + shop counter verified -> allowed
      bookingDoc.pickupAuthorization = {
        mode: 'PROXY',
        status: 'APPROVED',
        proxyFullName: 'Nguyễn Văn B',
      };
      identityServiceMock.hasValidBookingIdentity.mockResolvedValueOnce(true);
      const res = await svc.customerConfirmPickup(
        bookingId.toString(),
        customerId.toString(),
      );
      expect(res.success).toBe(true);
      expect(bookingDoc.status).toBe(BookingStatus.PickedUp);
    });
  });
});
