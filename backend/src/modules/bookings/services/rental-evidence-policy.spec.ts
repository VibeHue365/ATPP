import { BadRequestException } from '@nestjs/common';
import {
  assertRentalEvidenceUploadWindow,
  isEarlyRentalPickupAllowed,
  RENTAL_EVIDENCE_DISPUTE_RETENTION_MS,
  RENTAL_EVIDENCE_RETENTION_MS,
} from './rental-evidence-policy';

describe('rental evidence upload window', () => {
  const dueAt = new Date('2026-11-25T10:00:00.000Z');
  const origAllowEarly = process.env.ALLOW_EARLY_RENTAL_PICKUP;
  const origNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (origAllowEarly === undefined) {
      delete process.env.ALLOW_EARLY_RENTAL_PICKUP;
    } else {
      process.env.ALLOW_EARLY_RENTAL_PICKUP = origAllowEarly;
    }
    if (origNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = origNodeEnv;
    }
  });

  it('retains submitted handover evidence for 30 days (normal) and 180 days (disputed)', () => {
    expect(RENTAL_EVIDENCE_RETENTION_MS).toBe(30 * 24 * 60 * 60 * 1000);
    expect(RENTAL_EVIDENCE_DISPUTE_RETENTION_MS).toBe(180 * 24 * 60 * 60 * 1000);
  });

  it('accepts pickup evidence only within 24 hours around pickup', () => {
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'PICKUP', dueAt, now: new Date('2026-11-24T10:00:00.000Z') })).not.toThrow();
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'PICKUP', dueAt, now: new Date('2026-11-26T10:00:01.000Z') })).toThrow(BadRequestException);
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'PICKUP', dueAt, now: new Date('2026-11-17T10:00:00.000Z') })).toThrow(BadRequestException);
  });

  it('bypasses pickup and return upload windows when allowEarlyPickup is enabled for demo', () => {
    expect(() =>
      assertRentalEvidenceUploadWindow({
        purpose: 'PICKUP',
        dueAt,
        now: new Date('2026-11-17T10:00:00.000Z'),
        allowEarlyPickup: true,
      }),
    ).not.toThrow();
    expect(() =>
      assertRentalEvidenceUploadWindow({
        purpose: 'RETURN',
        dueAt,
        now: new Date('2026-11-17T10:00:00.000Z'),
        allowEarlyPickup: true,
      }),
    ).not.toThrow();
  });

  it('evaluates isEarlyRentalPickupAllowed consistently with ALLOW_EARLY_RENTAL_PICKUP and NODE_ENV', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.ALLOW_EARLY_RENTAL_PICKUP;
    expect(isEarlyRentalPickupAllowed()).toBe(false);

    process.env.ALLOW_EARLY_RENTAL_PICKUP = 'true';
    expect(isEarlyRentalPickupAllowed()).toBe(true);

    process.env.NODE_ENV = 'development';
    process.env.ALLOW_EARLY_RENTAL_PICKUP = 'false';
    expect(isEarlyRentalPickupAllowed()).toBe(false);

    delete process.env.ALLOW_EARLY_RENTAL_PICKUP;
    expect(isEarlyRentalPickupAllowed()).toBe(true);
  });

  it('accepts late return evidence up to seven days and lets admins recover exceptions', () => {
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'RETURN', dueAt, now: new Date('2026-12-02T10:00:00.000Z') })).not.toThrow();
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'RETURN', dueAt, now: new Date('2026-12-03T10:00:00.000Z') })).toThrow(BadRequestException);
    expect(() => assertRentalEvidenceUploadWindow({ purpose: 'RETURN', dueAt, now: new Date('2027-01-01T00:00:00.000Z'), isAdmin: true })).not.toThrow();
  });
});
