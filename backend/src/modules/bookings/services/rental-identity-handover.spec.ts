import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { BookingStatus, BookingType } from '../schemas/booking.schema';
import { IdentityAuditAction } from '../../identity/schemas/identity-audit-log.schema';
import { RentalFulfillmentWorkflowService } from './rental-fulfillment-workflow.service';

function makeLeanQuery<T>(value: T) {
  return {
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  };
}

describe('RentalFulfillmentWorkflowService — CCCD counter verification & proxy pickup', () => {
  const customerId = new Types.ObjectId();
  const rentalProviderUserId = new Types.ObjectId();
  const rentalProviderId = new Types.ObjectId();
  const photoProviderUserId = new Types.ObjectId();
  const photoProviderId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();

  function buildRig(bookingOverrides: Record<string, any> = {}) {
    const booking: any = {
      _id: bookingId,
      bookingCode: 'TH-9001',
      bookingType: BookingType.AodaiRental,
      status: BookingStatus.PickupPending,
      customerId,
      providerIds: [rentalProviderId],
      contactInfo: { fullName: 'Trần Thị Vợ', phone: '0901111222' },
      customerIdentityCard: {
        identityDocumentId: new Types.ObjectId().toString(),
        hasIdentityCard: true,
        hasFrontImage: true,
        fullName: 'Trần Thị Vợ',
      },
      ...bookingOverrides,
    };

    const bookingModel: any = {
      findById: jest.fn(() => makeLeanQuery(booking)),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    };
    const bookingItemModel: any = {
      exists: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      find: jest.fn(() => makeLeanQuery([{ providerId: rentalProviderId }])),
    };
    const providerModel: any = {
      findOne: jest.fn((query: any) => {
        const uid = query?.userId?.toString();
        if (uid === rentalProviderUserId.toString()) {
          return makeLeanQuery({ _id: rentalProviderId, businessName: 'Tiệm Áo Dài Huế' });
        }
        if (uid === photoProviderUserId.toString()) {
          return makeLeanQuery({ _id: photoProviderId, businessName: 'Studio Ảnh Huế' });
        }
        return makeLeanQuery(null);
      }),
      find: jest.fn(() => makeLeanQuery([{ userId: rentalProviderUserId }])),
    };
    const notificationsService: any = {
      createNotification: jest.fn().mockResolvedValue(undefined),
      emitBookingUpdate: jest.fn(),
    };
    const identityService: any = {
      hasValidBookingIdentity: jest.fn().mockResolvedValue(true),
    };
    const identityAudit: any = {
      record: jest.fn().mockResolvedValue(undefined),
    };

    const service = new RentalFulfillmentWorkflowService(
      bookingModel,
      bookingItemModel,
      providerModel,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      notificationsService,
      undefined,
      identityService,
      identityAudit,
    );

    return {
      service,
      booking,
      bookingModel,
      bookingItemModel,
      notificationsService,
      identityService,
      identityAudit,
    };
  }

  const providerUser = {
    sub: rentalProviderUserId.toString(),
    email: 'shop@tago.vn',
    roles: ['PROVIDER'],
  } as any;

  const photoProviderUser = {
    sub: photoProviderUserId.toString(),
    email: 'studio@tago.vn',
    roles: ['PROVIDER'],
  } as any;

  const customerUser = {
    sub: customerId.toString(),
    email: 'vo@tago.vn',
    roles: ['CUSTOMER'],
  } as any;

  it('blocks photography-only provider on COMBO booking from verifying CCCD', async () => {
    const rig = buildRig({
      bookingType: BookingType.Combo,
      providerIds: [rentalProviderId, photoProviderId],
    });
    rig.bookingItemModel.exists.mockResolvedValueOnce(null);

    await expect(
      rig.service.verifyCounterIdentity(
        bookingId.toString(),
        photoProviderUser,
        { verificationMethod: 'PHYSICAL_CCCD' },
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('requires PICKUP_PENDING, valid CCCD, no pending reupload, and no unapproved/rejected proxy before counter verification', async () => {
    const earlyRig = buildRig({ status: BookingStatus.Confirmed });
    await expect(
      earlyRig.service.verifyCounterIdentity(bookingId.toString(), providerUser, {}),
    ).rejects.toThrow(BadRequestException);

    const reuploadRig = buildRig({
      identityReuploadRequest: { status: 'PENDING', reason: 'Ảnh mờ' },
    });
    await expect(
      reuploadRig.service.verifyCounterIdentity(bookingId.toString(), providerUser, {}),
    ).rejects.toThrow('tải lại ảnh CCCD');

    const rejectedProxyRig = buildRig({
      pickupAuthorization: { mode: 'PROXY', status: 'REJECTED', proxyFullName: 'Người lạ' },
    });
    await expect(
      rejectedProxyRig.service.verifyCounterIdentity(bookingId.toString(), providerUser, {}),
    ).rejects.toThrow('TỪ CHỐI');

    const okRig = buildRig({
      pickupAuthorization: {
        mode: 'PROXY',
        status: 'APPROVED',
        proxyFullName: 'Nguyễn Văn Chồng',
        proxyPhone: '0905123456',
      },
      // Legacy PROXY_CCCD_REQUIRED request from before the fix should be auto-resolved
      identityReuploadRequest: {
        status: 'PENDING',
        reasonCode: 'PROXY_CCCD_REQUIRED',
        reason: 'Old prompt',
      },
    });
    const res = await okRig.service.verifyCounterIdentity(
      bookingId.toString(),
      providerUser,
      { verificationMethod: 'VNEID', proxyIdLast4: '4321', note: 'Khớp mặt thật' },
    );
    expect(res.success).toBe(true);
    expect(res.identityCounterVerification.verified).toBe(true);
    expect(res.identityCounterVerification.verificationMethod).toBe('VNEID');
    expect(res.identityCounterVerification.recipientMode).toBe('PROXY');
    expect(res.identityCounterVerification.recipientNameSnapshot).toBe('Nguyễn Văn Chồng');
    expect(res.identityCounterVerification.proxyIdLast4).toBe('4321');
    expect(okRig.bookingModel.updateOne).toHaveBeenCalledWith(
      { _id: bookingId },
      expect.objectContaining({
        $set: expect.objectContaining({
          identityReuploadRequest: expect.objectContaining({ status: 'RESOLVED' }),
        }),
      }),
    );
    expect(okRig.identityAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: IdentityAuditAction.CounterVerified }),
    );
    expect(okRig.notificationsService.createNotification).toHaveBeenCalled();
    expect(okRig.notificationsService.emitBookingUpdate).toHaveBeenCalled();
  });

  it('requests CCCD re-upload, resets counter verification, logs audit, and notifies customer', async () => {
    const rig = buildRig({ identityCounterVerification: { verified: true } });
    const res = await rig.service.requestIdentityReupload(
      bookingId.toString(),
      providerUser,
      { reasonCode: 'NOT_MATCH_PERSON', reason: 'Ảnh tải lên không khớp người nhận.' },
    );
    expect(res.identityReuploadRequest.status).toBe('PENDING');
    expect(res.identityCounterVerification.verified).toBe(false);
    expect(rig.identityAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: IdentityAuditAction.ReuploadRequested }),
    );
    expect(rig.notificationsService.createNotification).toHaveBeenCalledWith(
      customerId.toString(),
      expect.stringContaining('tải lại CCCD'),
      expect.stringContaining('không khớp người nhận'),
      'HANDOVER',
      expect.any(Object),
    );
  });

  it('supports provider proxy request -> customer approve / reject / reset-self with notifications and audit', async () => {
    const rig = buildRig();
    const reqRes = await rig.service.requestPickupAuthorization(
      bookingId.toString(),
      providerUser,
      {
        proxyFullName: 'Nguyễn Văn Chồng',
        proxyPhone: '0905-123-456',
        proxyRelationship: 'Chồng',
        requireCccdReupload: true,
      },
    );
    expect(reqRes.pickupAuthorization.status).toBe('REQUESTED_BY_PROVIDER');
    expect(reqRes.pickupAuthorization.proxyPhone).toBe('0905123456');
    expect(reqRes.identityReuploadRequest).toBeNull();
    expect(rig.identityAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: IdentityAuditAction.ProxyRequested }),
    );

    // Customer must accept responsibility when approving
    const pendingRig = buildRig({
      pickupAuthorization: reqRes.pickupAuthorization,
    });
    await expect(
      pendingRig.service.respondPickupAuthorization(bookingId.toString(), customerUser, {
        action: 'APPROVE',
        responsibilityAccepted: false,
      }),
    ).rejects.toThrow(BadRequestException);

    const approveRes = await pendingRig.service.respondPickupAuthorization(
      bookingId.toString(),
      customerUser,
      { action: 'APPROVE', responsibilityAccepted: true },
    );
    expect(approveRes.pickupAuthorization.status).toBe('APPROVED');
    expect(pendingRig.identityAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: IdentityAuditAction.ProxyApproved }),
    );

    // Reject path warns shop urgently
    const rejectRig = buildRig({
      pickupAuthorization: reqRes.pickupAuthorization,
    });
    const rejectRes = await rejectRig.service.respondPickupAuthorization(
      bookingId.toString(),
      customerUser,
      { action: 'REJECT', rejectionReason: 'Tôi không nhờ ai lấy hộ' },
    );
    expect(rejectRes.pickupAuthorization.status).toBe('REJECTED');
    expect(rejectRig.identityAudit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: IdentityAuditAction.ProxyRejected }),
    );
    expect(rejectRig.notificationsService.createNotification).toHaveBeenCalledWith(
      rentalProviderUserId.toString(),
      expect.stringContaining('CẢNH BÁO'),
      expect.stringContaining('KHÔNG bàn giao'),
      'HANDOVER',
      expect.any(Object),
    );
  });

  it('blocks legacy saveCustomerIdentityCard fallback for PROVIDER role', async () => {
    const rig = buildRig();
    await expect(
      rig.service.saveCustomerIdentityCard(bookingId.toString(), providerUser, {
        fullName: 'Fake',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects CCCD handover actions on PHOTOGRAPHY-only bookings', async () => {
    const rig = buildRig({
      bookingType: BookingType.Photography,
      status: BookingStatus.Confirmed,
      providerIds: [photoProviderId],
    });
    const photoUser = { sub: photoProviderUserId.toString(), roles: ['PROVIDER'] } as any;
    await expect(
      rig.service.requestIdentityReupload(bookingId.toString(), photoUser, {
        reasonCode: 'IMAGE_BLURRY',
        reason: 'Ảnh mờ',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      rig.service.requestPickupAuthorization(bookingId.toString(), photoUser, {
        proxyFullName: 'Nguyễn Văn B',
        proxyPhone: '0909888777',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
