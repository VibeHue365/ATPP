// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CheckoutContractsReviewModal } from '../src/components/contracts/CheckoutContractsReviewModal';
import { contractService } from '../src/services/contractService';

vi.mock('../src/services/contractService', () => ({
  resolveDamageCompensationRules: vi.fn(() => ({
    requiresAssetValue: false,
    minorDamage: { method: 'FIXED_FEE', fixedFeeAmount: 50000 },
    moderateDamage: { method: 'FIXED_FEE', fixedFeeAmount: 100000 },
    severeDamage: { method: 'ACTUAL_REPAIR_COST' },
    totalLoss: { method: 'PERCENTAGE_ON_ASSET', percentageOfAsset: 100 },
  })),
  contractService: {
    getBookingReadiness: vi.fn(),
    getContractDetail: vi.fn(),
    submitConsent: vi.fn(),
    refreshContracts: vi.fn(),
  },
}));

describe('CheckoutContractsReviewModal shop-grouped review', () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('groups multiple bookings of the same shop into 1 contract tab, submits consent for all bookings in that shop, auto-advances to the next shop, and shows accepted badge', async () => {
    const acceptedContracts = new Set<string>();

    vi.mocked(contractService.getBookingReadiness).mockImplementation(async (bookingId: string) => {
      const map: Record<string, { providerId: string; contractId: string }> = {
        'bk-a-1': { providerId: 'prov-a', contractId: 'ctr-a-1' },
        'bk-a-2': { providerId: 'prov-a', contractId: 'ctr-a-2' },
        'bk-b-1': { providerId: 'prov-b', contractId: 'ctr-b-1' },
      };
      const entry = map[bookingId];
      return {
        requirement: 'REQUIRED',
        ready: acceptedContracts.has(entry.contractId),
        providers: [
          {
            providerId: entry.providerId,
            contractId: entry.contractId,
            status: acceptedContracts.has(entry.contractId) ? 'ACCEPTED' : 'AWAITING_CUSTOMER',
          },
        ],
      } as any;
    });

    vi.mocked(contractService.getContractDetail).mockImplementation(async (contractId: string) => {
      if (contractId === 'ctr-a-1') {
        return {
          contractId: 'ctr-a-1',
          providerId: 'prov-a',
          versionId: 'ver-a-1',
          version: 1,
          contractCode: 'V2-A1',
          contentHash: 'hash-a-1',
          bookingFingerprint: 'fp-a-1',
          renderedText: 'Hợp đồng A1',
          snapshot: {
            booking: { bookingCode: 'BK-A1' },
            provider: { businessName: 'Shop Áo Dài AAA' },
            customer: { fullName: 'Lee Ngoc' },
            providerItems: [
              {
                productName: 'Áo dài 1',
                rentalFrom: '2026-12-14T00:00:00+07:00',
                rentalTo: '2026-12-20T23:59:59+07:00',
                unitPrice: 1050000,
                depositAmount: 140000,
                quantity: 1,
              },
            ],
            pricing: {
              bookingSummary: {
                subTotal: 1050000,
                depositTotal: 140000,
                discountAmount: 0,
                grandTotal: 1190000,
              },
            },
            policies: {},
          },
        } as any;
      }
      if (contractId === 'ctr-a-2') {
        return {
          contractId: 'ctr-a-2',
          providerId: 'prov-a',
          versionId: 'ver-a-2',
          version: 1,
          contractCode: 'V2-A2',
          contentHash: 'hash-a-2',
          bookingFingerprint: 'fp-a-2',
          renderedText: 'Hợp đồng A2',
          snapshot: {
            booking: { bookingCode: 'BK-A2' },
            provider: { businessName: 'Shop Áo Dài AAA' },
            customer: { fullName: 'Lee Ngoc' },
            providerItems: [
              {
                productName: 'Áo dài 2',
                rentalFrom: '2026-12-11T00:00:00+07:00',
                rentalTo: '2026-12-26T23:59:59+07:00',
                unitPrice: 864000,
                depositAmount: 20000,
                quantity: 1,
              },
            ],
            pricing: {
              bookingSummary: {
                subTotal: 864000,
                depositTotal: 20000,
                discountAmount: 0,
                grandTotal: 884000,
              },
            },
            policies: {},
          },
        } as any;
      }
      return {
        contractId: 'ctr-b-1',
        providerId: 'prov-b',
        versionId: 'ver-b-1',
        version: 1,
        contractCode: 'V2-B1',
        contentHash: 'hash-b-1',
        bookingFingerprint: 'fp-b-1',
        renderedText: 'Hợp đồng B1',
        snapshot: {
          booking: { bookingCode: 'BK-B1' },
          provider: { businessName: 'Shop Áo Dài BBB' },
          customer: { fullName: 'Lee Ngoc' },
          providerItems: [
            {
              productName: 'Áo dài 3',
              rentalFrom: '2026-12-14T00:00:00+07:00',
              rentalTo: '2026-12-18T23:59:59+07:00',
              unitPrice: 1100000,
              depositAmount: 70000,
              quantity: 1,
            },
          ],
          pricing: {
            bookingSummary: {
              subTotal: 1100000,
              depositTotal: 70000,
              discountAmount: 0,
              grandTotal: 1170000,
            },
          },
          policies: {},
        },
      } as any;
    });

    vi.mocked(contractService.submitConsent).mockImplementation(async (contractId: string) => {
      acceptedContracts.add(contractId);
      return { ok: true } as any;
    });

    const onAllAccepted = vi.fn();

    render(
      <CheckoutContractsReviewModal
        isOpen={true}
        bookings={[
          { bookingId: 'bk-a-1', bookingCode: 'BK-A1' },
          { bookingId: 'bk-a-2', bookingCode: 'BK-A2' },
          { bookingId: 'bk-b-1', bookingCode: 'BK-B1' },
        ]}
        onClose={vi.fn()}
        onAllAccepted={onAllAccepted}
      />,
    );

    // 3 bookings across 2 shops -> 2 shop tabs
    const shopATab = await screen.findByText(/Shop Áo Dài AAA \(2 lịch thuê\)/i);
    expect(shopATab).toBeTruthy();
    expect(screen.getByText(/Shop Áo Dài BBB · Chờ chấp thuận/i)).toBeTruthy();

    // Merged preview shows both garments and combined grand total (1,190,000 + 884,000 = 2,074,000)
    expect(screen.getAllByText(/Áo dài 1/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Áo dài 2/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/2\.074\.000 đ/)).toBeTruthy();

    // Accept Shop A -> submits consent for both ctr-a-1 and ctr-a-2, and auto-advances to Shop B
    fireEvent.click(screen.getByRole('checkbox'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Chấp thuận hợp đồng này/i }));
    });

    await waitFor(() => {
      expect(contractService.submitConsent).toHaveBeenCalledTimes(2);
      expect(contractService.submitConsent).toHaveBeenCalledWith('ctr-a-1', expect.any(Object));
      expect(contractService.submitConsent).toHaveBeenCalledWith('ctr-a-2', expect.any(Object));
    });

    // Auto-advanced to Shop BBB
    await waitFor(() => {
      expect(screen.getAllByText(/Áo dài 3/i).length).toBeGreaterThan(0);
      expect(screen.getByText(/Shop Áo Dài AAA \(2 lịch thuê\) · Đã chấp thuận/i)).toBeTruthy();
    });

    // Switching back to Shop AAA shows [ ĐÃ CHẤP THUẬN ĐIỆN TỬ ] in Section V
    fireEvent.click(screen.getByText(/Shop Áo Dài AAA \(2 lịch thuê\) · Đã chấp thuận/i));
    await waitFor(() => {
      expect(screen.getByText(/ĐÃ CHẤP THUẬN ĐIỆN TỬ/i)).toBeTruthy();
    });
  });
});
