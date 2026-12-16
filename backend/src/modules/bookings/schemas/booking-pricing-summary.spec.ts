import mongoose from 'mongoose';
import { Booking, BookingSchema, BookingType } from './booking.schema';

describe('BUG-NUM-03 BookingSchema pricingSummary fields', () => {
  const modelName = 'BookingPricingSummaryTest';
  const BookingModel =
    mongoose.models[modelName] || mongoose.model(modelName, BookingSchema);

  it('persists platformSubsidyAmount and amountDueNow instead of stripping them under strict mode', () => {
    const doc = new BookingModel({
      bookingCode: 'B-TEST-001',
      customerId: new mongoose.Types.ObjectId(),
      bookingType: BookingType.Combo,
      pricingSummary: {
        subTotal: 500000,
        depositTotal: 140000,
        discountAmount: 100000,
        comboDiscountTotal: 50000,
        voucherDiscountTotal: 50000,
        platformSubsidyAmount: 30000,
        amountDueNow: 540000,
        travelFee: 0,
        overtimeFee: 0,
        lateFee: 0,
        damageFee: 0,
        grandTotal: 540000,
      },
    }) as Booking;

    expect(doc.pricingSummary.platformSubsidyAmount).toBe(30000);
    expect(doc.pricingSummary.amountDueNow).toBe(540000);
  });

  it('defaults platformSubsidyAmount and amountDueNow to 0 when omitted', () => {
    const doc = new BookingModel({
      bookingCode: 'B-TEST-002',
      customerId: new mongoose.Types.ObjectId(),
      bookingType: BookingType.AoDaiRental,
      pricingSummary: {
        subTotal: 300000,
        grandTotal: 300000,
      },
    }) as Booking;

    expect(doc.pricingSummary.platformSubsidyAmount).toBe(0);
    expect(doc.pricingSummary.amountDueNow).toBe(0);
  });
});
