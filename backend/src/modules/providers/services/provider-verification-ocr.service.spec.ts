import { HttpException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ProviderVerificationService } from './provider-verification.service';
import { ProviderDocumentOcrService } from './provider-document-ocr.service';
import {
  OcrStatus,
  ProviderDocumentType,
} from '../schemas/provider-verification.schema';

describe('ProviderVerificationService OCR', () => {
  const verificationId = new Types.ObjectId();
  const ownerName = 'Đặng Văn A';
  let auditLogModel: { countDocuments: jest.Mock };
  let service: ProviderVerificationService;

  beforeEach(() => {
    auditLogModel = { countDocuments: jest.fn() };
    service = new ProviderVerificationService(
      {} as any,
      {} as any,
      {} as any,
      auditLogModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('masks and hashes a 9-digit identity number while matching a Vietnamese owner name', async () => {
    jest.spyOn(service as any, 'runTesseractForVersion').mockResolvedValue({
      text: 'DANG VAN A CCCD 012345678',
      confidence: 0.92,
    });

    const result = await (service as any).extractSafeOcrResult(
      { mimeType: 'image/jpeg' },
      { businessProfile: { ownerName } },
      ProviderDocumentType.IdentityCardFront,
    );

    expect(result.ocrStatus).toBe(OcrStatus.Passed);
    expect(result.mismatchFlags).toEqual([]);
    expect(result.extractedFields).toMatchObject({
      fullName: ownerName,
      idNumberMasked: '*****5678',
    });
    expect(
      (result.extractedFields as Record<string, string>).idNumberHash,
    ).toHaveLength(64);
  });

  it('returns low confidence before a profile mismatch warning', async () => {
    jest.spyOn(service as any, 'runTesseractForVersion').mockResolvedValue({
      text: '012345678',
      confidence: 0.65,
    });

    const result = await (service as any).extractSafeOcrResult(
      { mimeType: 'image/jpeg' },
      { businessProfile: { ownerName } },
      ProviderDocumentType.IdentityCardFront,
    );

    expect(result.ocrStatus).toBe(OcrStatus.LowConfidence);
    expect(result.mismatchFlags).toContain('OWNER_NAME_NOT_FOUND_IN_OCR_TEXT');
  });

  it('returns manual review without storing sensitive values for PDFs', async () => {
    const result = await (service as any).extractSafeOcrResult(
      { mimeType: 'application/pdf' },
      { businessProfile: { ownerName } },
      ProviderDocumentType.BusinessLicense,
    );

    expect(result.ocrStatus).toBe(OcrStatus.NeedsManualReview);
    expect(result.extractedFields).toEqual({
      fullName: ownerName,
      idNumberMasked: null,
      idNumberHash: null,
    });
  });

  it('enforces the per-user OCR hourly limit', async () => {
    auditLogModel.countDocuments
      .mockResolvedValueOnce(5)
      .mockResolvedValueOnce(0);

    await expect(
      (service as any).assertOcrRateLimit(
        { sub: new Types.ObjectId().toString(), roles: ['CUSTOMER'] },
        verificationId,
        ProviderDocumentType.IdentityCardFront,
      ),
    ).rejects.toBeInstanceOf(HttpException);
  });
});

describe('ProviderDocumentOcrService name comparison', () => {
  const ocrService = new ProviderDocumentOcrService(
    {} as any,
    {} as any,
    {} as any,
    { get: (_key: string, fallback?: string) => fallback } as any,
  );

  it('does not false-match short ownerName "dsd" against noisy CCCD lines containing "NGUYỄN MINH AN" and "d"', () => {
    const lines = [
      'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
      'CĂN CƯỚC CÔNG DÂN',
      'Số / No.: 012345678901',
      'Họ và tên / Full name:',
      'NGUYỄN MINH AN',
      'd',
      'Ngày sinh / Date of birth: 01/01/1995',
    ];

    const detected = (ocrService as any).extractFullName(lines);
    expect(detected).toBe('NGUYỄN MINH AN');

    const directSim = (ocrService as any).compareNormalizedNames(
      'dsd',
      detected,
    );
    expect(directSim).toBeLessThan(0.6);

    const fallbackSim = (ocrService as any).nameSimilarity('dsd', lines);
    expect(fallbackSim).toBeLessThan(0.6);
  });

  it('matches accented Vietnamese ownerName against uppercase CCCD full name', () => {
    const lines = [
      'Họ và tên / Full name:',
      'NGUYỄN MINH AN',
      'Ngày sinh: 01/01/1995',
    ];

    const detected = (ocrService as any).extractFullName(lines);
    expect(detected).toBe('NGUYỄN MINH AN');
    expect(
      (ocrService as any).compareNormalizedNames('Nguyễn Minh An', detected),
    ).toBe(1);
    expect(
      (ocrService as any).nameSimilarity('Nguyễn Minh An', lines),
    ).toBe(1);
  });

  it('extracts Vietnamese accented DOB and address without requiring English labels', () => {
    const lines = [
      'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',
      'Họ và tên: NGUYỄN MINH AN',
      'Ngày sinh: 01/01/1995',
      'Nơi thường trú:',
      '123 Đường Láng, Phường Láng Hạ',
      'Quận Đống Đa, Hà Nội',
      'Có giá trị đến: 01/01/2030',
    ];
    const fullText = lines.join('\n');

    expect((ocrService as any).extractDob(fullText)).toBe('01/01/1995');
    expect((ocrService as any).extractAddress(lines)).toBe(
      '123 Đường Láng, Phường Láng Hạ, Quận Đống Đa, Hà Nội',
    );
  });
});

describe('ProviderVerificationService OCR rate limit and back-side rules', () => {
  const verificationId = new Types.ObjectId();

  it('exempts ADMIN from per-user OCR rate limit', async () => {
    const auditLogModel = { countDocuments: jest.fn().mockResolvedValue(99) };
    const service = new ProviderVerificationService(
      {} as any,
      {} as any,
      {} as any,
      auditLogModel as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await expect(
      (service as any).assertOcrRateLimit(
        { sub: new Types.ObjectId().toString(), roles: ['ADMIN'] },
        verificationId,
        ProviderDocumentType.IdentityCardFront,
      ),
    ).resolves.toBeUndefined();
    expect(auditLogModel.countDocuments).not.toHaveBeenCalled();
  });

  it('does not fail IDENTITY_CARD_BACK when no 9-12 digit ID number or owner name appears', async () => {
    const service = new ProviderVerificationService(
      {} as any,
      {} as any,
      {} as any,
      { countDocuments: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
    jest.spyOn(service as any, 'runTesseractForVersion').mockResolvedValue({
      text: 'Đặc điểm nhận dạng: Nốt ruồi CỤC TRƯỞNG CỤC CẢNH SÁT',
      confidence: 0.9,
    });

    const result = await (service as any).extractSafeOcrResult(
      { mimeType: 'image/jpeg' },
      { businessProfile: { ownerName: 'Nguyễn Minh An' } },
      ProviderDocumentType.IdentityCardBack,
    );

    expect(result.ocrStatus).toBe(OcrStatus.Passed);
    expect(result.mismatchFlags).toEqual([]);
  });
});
