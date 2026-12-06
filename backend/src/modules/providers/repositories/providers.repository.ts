import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Provider, ProviderDocument } from '../schemas/provider.schema';
import {
  ProviderSchedule,
  ProviderScheduleDocument,
  ScheduleCapability,
  ScheduleType,
} from '../../products/schemas/provider-schedule.schema';

@Injectable()
export class ProvidersRepository {
  constructor(
    @InjectModel(Provider.name) private readonly providerModel: Model<Provider>,
    @InjectModel(ProviderSchedule.name)
    private readonly scheduleModel: Model<ProviderSchedule>,
  ) {}

  async findByUserId(userId: Types.ObjectId): Promise<ProviderDocument | null> {
    return this.providerModel.findOne({ userId });
  }

  async findByUserIdWithWallet(
    userId: Types.ObjectId,
  ): Promise<ProviderDocument | null> {
    return this.providerModel
      .findOne({ userId })
      .select('+wallet +paymentAccounts');
  }

  async findById(providerId: Types.ObjectId): Promise<ProviderDocument | null> {
    return this.providerModel.findById(providerId);
  }

  async create(data: Partial<Provider>): Promise<ProviderDocument> {
    return this.providerModel.create(data);
  }

  async update(
    providerId: Types.ObjectId,
    update: Partial<Provider>,
  ): Promise<ProviderDocument | null> {
    return this.providerModel.findByIdAndUpdate(
      providerId,
      { $set: update },
      { new: true },
    );
  }

  async addPortfolioImage(
    providerId: Types.ObjectId,
    imageUrl: string,
  ): Promise<ProviderDocument | null> {
    return this.providerModel.findByIdAndUpdate(
      providerId,
      { $addToSet: { 'media.images': imageUrl } },
      { new: true },
    );
  }

  async removePortfolioImage(
    providerId: Types.ObjectId,
    imageUrl: string,
  ): Promise<ProviderDocument | null> {
    return this.providerModel.findByIdAndUpdate(
      providerId,
      { $pull: { 'media.images': imageUrl } },
      { new: true },
    );
  }

  // SCHEDULE METHODS
  async findSchedulesByProviderId(
    providerId: Types.ObjectId,
  ): Promise<ProviderScheduleDocument[]> {
    return this.scheduleModel.find({ providerId });
  }

  async upsertRecurringSchedule(
    providerId: Types.ObjectId,
    dayOfWeek: number,
    workingHours: Array<{ start: string; end: string }>,
    capability: ScheduleCapability | null = null,
    hourlySlotDurationMinutes = 120,
  ): Promise<ProviderScheduleDocument> {
    const result = await this.scheduleModel
      .findOneAndUpdate(
        {
          providerId,
          dayOfWeek,
          scheduleType: ScheduleType.Recurring,
          capability: capability ?? null,
        },
        { $set: { workingHours, offDays: [], capability: capability ?? null, hourlySlotDurationMinutes } },
        { upsert: true, new: true },
      )
      .exec();
    return result;
  }

  async findRecurringSchedules(
    providerId: Types.ObjectId,
    dayOfWeeks?: number[],
  ): Promise<ProviderScheduleDocument[]> {
    const filter: Record<string, any> = {
      providerId,
      scheduleType: ScheduleType.Recurring,
    };
    if (Array.isArray(dayOfWeeks) && dayOfWeeks.length > 0) {
      filter.dayOfWeek = { $in: dayOfWeeks };
    }
    return this.scheduleModel.find(filter).exec();
  }

  async deleteRecurringSchedules(
    providerId: Types.ObjectId,
    dayOfWeeks: number[],
    capability: ScheduleCapability | null = null,
  ): Promise<number> {
    if (!Array.isArray(dayOfWeeks) || dayOfWeeks.length === 0) return 0;
    const capabilityFilter =
      capability === null
        ? { $or: [{ capability: null }, { capability: { $exists: false } }] }
        : { capability };
    const res = await this.scheduleModel
      .deleteMany({
        providerId,
        scheduleType: ScheduleType.Recurring,
        dayOfWeek: { $in: dayOfWeeks },
        ...capabilityFilter,
      })
      .exec();
    return res.deletedCount || 0;
  }

  async upsertSpecificDateSchedule(
    providerId: Types.ObjectId,
    specificDate: Date,
    offDays: Date[],
    customSlots: Array<{ timeSlot: string; status: string }>,
    capability: ScheduleCapability | null = null,
    reason?: string | null,
  ): Promise<ProviderScheduleDocument> {
    // Normalize date to midnight
    const normalizedDate = new Date(specificDate);
    normalizedDate.setHours(0, 0, 0, 0);

    const updateDoc: any = {
      offDays,
      customSlots,
      workingHours: [],
      capability: capability ?? null,
    };
    if (reason !== undefined) {
      updateDoc.reason = reason;
    }

    const result = await this.scheduleModel
      .findOneAndUpdate(
        {
          providerId,
          specificDate: normalizedDate,
          scheduleType: ScheduleType.SpecificDate,
          capability: capability ?? null,
        },
        { $set: updateDoc },
        { upsert: true, new: true },
      )
      .exec();
    return result;
  }
}
