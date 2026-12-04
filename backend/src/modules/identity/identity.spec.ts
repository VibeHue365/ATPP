import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createHash, randomBytes } from 'crypto';
import { Types } from 'mongoose';
import sharp from 'sharp';
import { BookingStatus } from '../bookings/schemas/booking.schema';
import { BookingItemType } from '../bookings/schemas/booking-item.schema';
import { RentalFulfillmentStatus } from '../bookings/schemas/rental-fulfillment.types';
import { BookingsService } from '../bookings/services/bookings.service';
import { VerificationStatus } from '../providers/schemas/provider-verification.schema';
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
      expect(meta.width).toBe(640);
      expect(stamped.equals(baseJpeg)).toBe(false);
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
        privateStorage,
        auditService,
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
