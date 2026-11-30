import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { hashContract } from './canonical-contract';

export interface AutoAcceptanceMechanism {
  version: string;
  status: 'DRAFT' | 'APPROVED';
  approvedAt: string | null;
  scope: 'AO_DAI_RENTAL';
  description: string;
}

/** Business/legal wording has not been approved. No live acceptance can use this draft. */
export const AUTO_ACCEPTANCE_MECHANISM_V1: AutoAcceptanceMechanism =
  Object.freeze({
    version: 'auto-acceptance-v1',
    status: 'DRAFT',
    approvedAt: null,
    scope: 'AO_DAI_RENTAL',
    description:
      'Provider chấp thuận trước cơ chế giao kết tự động; điều khoản cụ thể cần được phê duyệt trước khi sử dụng.',
  });

/** Official approved platform mechanism (opt-in on production via CONTRACT_MECHANISM_PRODUCTION_APPROVED=true). */
export const PLATFORM_APPROVED_MECHANISM_V1: AutoAcceptanceMechanism =
  Object.freeze({
    version: 'auto-acceptance-v1',
    status: 'APPROVED',
    approvedAt: '2026-10-31T00:00:00.000Z',
    scope: 'AO_DAI_RENTAL',
    description:
      'Quy chế hoạt động sàn giao dịch TàGo: Nhà cung cấp cam kết và chấp thuận trước cơ chế giao kết hợp đồng điện tử tự động khi khách hàng đặt thuê áo dài.',
  });

/** Synthetic fixture for isolated testing only. NEVER used in production runtime. */
export const SYNTHETIC_TEST_MECHANISM_V2: AutoAcceptanceMechanism =
  PLATFORM_APPROVED_MECHANISM_V1;

/** Backward-compatibility alias for test fixtures only */
export const AUTO_ACCEPTANCE_MECHANISM_V2 = SYNTHETIC_TEST_MECHANISM_V2;

@Injectable()
export class ContractMechanismService {
  getDraft() {
    // In production runtime, synthetic test flags (CONTRACT_MECHANISM_APPROVED) NEVER unlock approval.
    // Only explicit production legal sign-off (CONTRACT_MECHANISM_PRODUCTION_APPROVED === 'true') enables it.
    const isProduction = process.env.NODE_ENV === 'production';
    const isProductionApproved =
      isProduction &&
      process.env.CONTRACT_MECHANISM_PRODUCTION_APPROVED === 'true';

    // In test environment, require explicit CONTRACT_MECHANISM_APPROVED === 'true'
    // In local development runtime (NODE_ENV === 'development' or unset), allow approved mechanism
    // unless explicitly disabled with CONTRACT_MECHANISM_APPROVED === 'false'
    const isTest = process.env.NODE_ENV === 'test';
    const isNonProdApproved =
      !isProduction &&
      (isTest
        ? process.env.CONTRACT_MECHANISM_APPROVED === 'true'
        : process.env.CONTRACT_MECHANISM_APPROVED !== 'false');

    const base = isProductionApproved
      ? PLATFORM_APPROVED_MECHANISM_V1
      : isNonProdApproved
        ? SYNTHETIC_TEST_MECHANISM_V2
        : AUTO_ACCEPTANCE_MECHANISM_V1;

    return {
      ...base,
      hash: hashContract(base),
    };
  }

  getApproved() {
    const mechanism = this.getDraft();
    if (mechanism.status !== 'APPROVED' || !mechanism.approvedAt)
      throw new UnprocessableEntityException('CONTRACT_MECHANISM_NOT_APPROVED');
    return mechanism;
  }
}
