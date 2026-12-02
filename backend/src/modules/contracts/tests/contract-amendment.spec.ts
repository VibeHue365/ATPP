import { Types } from 'mongoose';
import { hashContract } from '../canonical-contract';
import { ContractAmendmentService } from '../contract-amendment.service';
import { ContractEvidenceService } from '../contract-evidence.service';
import { ContractPdfGenerator } from '../contract-pdf-generator';
import { ContractAmendmentStatus } from '../schemas/contract-amendment.schema';
import {
  ContractDocumentStatus,
  ContractVersionState,
} from '../schemas/contract-version.schema';

describe('Contract Amendments on Post-Payment Reschedule', () => {
  it('creates an immutable ContractAmendment linking old/new schedule without mutating EFFECTIVE ContractVersion', async () => {
    const bookingId = new Types.ObjectId();
    const bookingItemId = new Types.ObjectId();
    const contractId = new Types.ObjectId();
    const versionId = new Types.ObjectId();
    const customerId = new Types.ObjectId();
    const providerId = new Types.ObjectId();

    const originalSnapshotHash = hashContract({ original: 'v1' });
    const effectiveVersion = {
      _id: versionId,
      contractId,
      bookingId,
      version: 1,
      state: ContractVersionState.Effective,
      contentHash: originalSnapshotHash,
      bookingFingerprint: hashContract({ fp: 1 }),
      renderedText: 'Nội dung hợp đồng gốc không đổi',
      snapshot: {
        bookingId: bookingId.toString(),
        customerId: customerId.toString(),
        providerId: providerId.toString(),
        bookingType: 'AODAI_RENTAL',
        bookingItemIds: [bookingItemId.toString()],
        booking: { bookingCode: 'BK_AMEND_1' },
        customer: { fullName: 'Nguyễn Văn A' },
        provider: { businessName: 'Áo Dài Cố Đô' },
        providerItems: [{ name: 'Áo dài gấm', rentalFrom: '2026-12-10', rentalTo: '2026-12-12' }],
        pricing: { grandTotal: 500000, depositTotal: 200000 },
        policies: {},
        template: {},
      },
      document: {
        status: ContractDocumentStatus.Ready,
        bucket: 'contracts',
        storageKey: 'contracts/c1/v1.pdf',
        sha256: 'abc',
      },
    };

    const createdDocs: any[] = [];
    const amendmentsModel: any = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          select: jest.fn().mockReturnValue({
            session: jest.fn().mockReturnValue({
              lean: jest.fn().mockResolvedValue(null),
            }),
          }),
        }),
      }),
      find: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          lean: jest.fn().mockImplementation(async () => createdDocs),
        }),
      }),
      findById: jest.fn().mockImplementation(async (id: string) =>
        createdDocs.find((d) => d._id.toString() === id.toString()) || null,
      ),
      create: jest.fn().mockImplementation(async (docs: any[]) => {
        const doc = {
          _id: new Types.ObjectId(),
          ...docs[0],
          save: jest.fn().mockResolvedValue(true),
        };
        createdDocs.push(doc);
        return [doc];
      }),
    };

    const versionsModel: any = {
      findOne: jest.fn().mockReturnValue({
        sort: jest.fn().mockReturnValue({
          session: jest.fn().mockReturnValue({
            lean: jest.fn().mockResolvedValue(effectiveVersion),
          }),
        }),
      }),
      findById: jest.fn().mockResolvedValue(effectiveVersion),
      updateOne: jest.fn(),
    };

    const contractsModel: any = {
      findById: jest.fn().mockImplementation((id: any) => {
        const val =
          id.toString() === contractId.toString()
            ? {
                _id: contractId,
                contractCode: 'CTR-AMEND-01',
                customerId,
                providerId,
                bookingId,
                currentVersionId: versionId,
              }
            : null;
        return Object.assign(Promise.resolve(val), {
          session: () => ({ lean: async () => val }),
          lean: async () => val,
        });
      }),
    };

    const amendmentService = new ContractAmendmentService(
      amendmentsModel,
      versionsModel,
      contractsModel,
    );

    const amendment1 = await amendmentService.recordRescheduleAmendment({
      bookingId: bookingId.toString(),
      bookingItemId: bookingItemId.toString(),
      requestedBy: customerId.toString(),
      approvedBy: providerId.toString(),
      oldSchedule: {
        rentalFrom: new Date('2026-12-10'),
        rentalTo: new Date('2026-12-12'),
      },
      newSchedule: {
        rentalFrom: new Date('2026-12-15'),
        rentalTo: new Date('2026-12-17'),
      },
      reason: 'Đổi ngày chụp cưới',
    });

    expect(amendment1).not.toBeNull();
    expect(amendment1!.amendmentNumber).toBe(1);
    expect(amendment1!.status).toBe(ContractAmendmentStatus.Effective);
    expect(amendment1!.contentHash).toMatch(/^[a-f0-9]{64}$/);
    // Original ContractVersion MUST NOT be mutated
    expect(versionsModel.updateOne).not.toHaveBeenCalled();
    expect(effectiveVersion.contentHash).toBe(originalSnapshotHash);

    // Price change requires customer reconfirmation
    const amendment2 = await amendmentService.recordRescheduleAmendment({
      bookingId: bookingId.toString(),
      bookingItemId: bookingItemId.toString(),
      requestedBy: customerId.toString(),
      approvedBy: providerId.toString(),
      oldSchedule: { shootDate: '2026-12-15', shootTimeSlot: '08:00-10:00' },
      newSchedule: { shootDate: '2026-12-18', shootTimeSlot: '14:00-16:00' },
      priceDelta: 100000,
    });
    expect(amendment2!.requiresCustomerReconfirm).toBe(true);
    expect(amendment2!.status).toBe(ContractAmendmentStatus.PendingCustomerReconfirm);

    const confirmed = await amendmentService.confirmAmendment(
      customerId.toString(),
      amendment2!._id.toString(),
    );
    expect(confirmed.status).toBe(ContractAmendmentStatus.Effective);
    expect(confirmed.customerReconfirmedAt).toBeInstanceOf(Date);

    // Evidence PDF stream regenerates preserving original contract + appending amendments
    const genSpy = jest.spyOn(ContractPdfGenerator, 'generate');
    const evidenceService = new ContractEvidenceService(
      contractsModel,
      versionsModel,
      {
        findOne: jest.fn().mockReturnValue({
          lean: jest.fn().mockResolvedValue({
            occurredAt: new Date(),
            authenticationMethod: 'CLICKWRAP',
            actorUserId: customerId,
          }),
        }),
      } as any,
      {} as any,
      {
        booking: jest.fn().mockResolvedValue({
          _id: bookingId,
          customerId,
          providerIds: [providerId],
        }),
        assertContractReader: jest.fn().mockResolvedValue(true),
      } as any,
      amendmentService,
    );

    const pdfOut = await evidenceService.getPdfStream(
      { sub: customerId.toString(), roles: ['CUSTOMER'] } as any,
      contractId.toString(),
    );

    expect(pdfOut.filename).toContain('with-amendments.pdf');
    expect(genSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        contentHash: originalSnapshotHash,
        amendments: expect.arrayContaining([
          expect.objectContaining({
            amendmentNumber: 1,
            oldScheduleLabel: '2026-12-10 -> 2026-12-12',
            newScheduleLabel: '2026-12-15 -> 2026-12-17',
          }),
        ]),
      }),
    );
    genSpy.mockRestore();
  });
});
