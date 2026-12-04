import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'crypto';
import { Model, Types } from 'mongoose';
import {
  IdentityAuditAction,
  IdentityAuditLog,
  IdentityAuditLogDocument,
} from '../schemas/identity-audit-log.schema';
import { IdentityPurpose } from '../schemas/identity-document.schema';

export interface RecordIdentityAuditInput {
  documentId?: Types.ObjectId | string | null;
  ownerUserId?: Types.ObjectId | string | null;
  actorUserId?: Types.ObjectId | string | null;
  actorRole: string;
  actorLabel?: string | null;
  action: IdentityAuditAction;
  purpose: IdentityPurpose;
  contextId: string;
  side?: 'front' | 'back' | null;
  reason?: string | null;
  denialReason?: string | null;
  watermarkApplied?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
  metadata?: Record<string, unknown>;
}

const FORBIDDEN_META_KEYS = new Set([
  'idnumber',
  'idnumberencrypted',
  'dek',
  'encrypteddek',
  'kek',
  'buffer',
  'frontbase64',
  'backbase64',
]);

function sanitizeMetadata(
  input?: Record<string, unknown>,
): Record<string, unknown> {
  if (!input || typeof input !== 'object') return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (FORBIDDEN_META_KEYS.has(k.toLowerCase())) continue;
    clean[k] = v;
  }
  return clean;
}

function toOptionalObjectId(
  value?: Types.ObjectId | string | null,
): Types.ObjectId | null {
  if (!value) return null;
  if (value instanceof Types.ObjectId) return value;
  return Types.ObjectId.isValid(value) ? new Types.ObjectId(value) : null;
}

export function maskIpAddress(ip?: string | null): string | null {
  if (!ip) return null;
  const clean = ip.trim();
  if (!clean) return null;
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.*.*`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':');
    return `${parts.slice(0, 3).join(':')}:*`;
  }
  return '***';
}

export function computeAuditEntryHash(
  prevHash: string,
  payload: {
    documentId: string | null;
    ownerUserId: string | null;
    actorUserId: string | null;
    actorRole: string;
    action: string;
    purpose: string;
    contextId: string;
    side: string | null;
    reason: string | null;
    denialReason: string | null;
    watermarkApplied: boolean;
    createdAtIso: string;
  },
): string {
  const canonical = JSON.stringify([
    payload.documentId,
    payload.ownerUserId,
    payload.actorUserId,
    payload.actorRole,
    payload.action,
    payload.purpose,
    payload.contextId,
    payload.side,
    payload.reason,
    payload.denialReason,
    payload.watermarkApplied,
    payload.createdAtIso,
  ]);
  return createHash('sha256')
    .update(`${prevHash}|${canonical}`)
    .digest('hex');
}

@Injectable()
export class IdentityAuditService {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    @InjectModel(IdentityAuditLog.name)
    private readonly auditModel: Model<IdentityAuditLog>,
  ) {}

  async record(input: RecordIdentityAuditInput): Promise<IdentityAuditLogDocument | null> {
    const task = this.writeQueue.then(async () => {
      const latest = await this.auditModel
        .findOne({})
        .sort({ createdAt: -1, _id: -1 })
        .select('entryHash')
        .lean()
        .exec();

      const prevHash = latest?.entryHash || 'GENESIS';
      const createdAt = new Date();
      const docObjId = toOptionalObjectId(input.documentId);
      const ownerObjId = toOptionalObjectId(input.ownerUserId);
      const actorObjId = toOptionalObjectId(input.actorUserId);
      const safeMeta = sanitizeMetadata(input.metadata);
      const watermarkApplied = Boolean(input.watermarkApplied);

      const entryHash = computeAuditEntryHash(prevHash, {
        documentId: docObjId ? docObjId.toString() : null,
        ownerUserId: ownerObjId ? ownerObjId.toString() : null,
        actorUserId: actorObjId ? actorObjId.toString() : null,
        actorRole: input.actorRole,
        action: input.action,
        purpose: input.purpose,
        contextId: input.contextId,
        side: input.side ?? null,
        reason: input.reason ?? null,
        denialReason: input.denialReason ?? null,
        watermarkApplied,
        createdAtIso: createdAt.toISOString(),
      });

      return this.auditModel.create({
        documentId: docObjId,
        ownerUserId: ownerObjId,
        actorUserId: actorObjId,
        actorRole: input.actorRole,
        actorLabel: input.actorLabel ?? null,
        action: input.action,
        purpose: input.purpose,
        contextId: input.contextId,
        side: input.side ?? null,
        reason: input.reason ?? null,
        denialReason: input.denialReason ?? null,
        watermarkApplied,
        ipAddress: input.ipAddress ?? null,
        userAgent: input.userAgent ?? null,
        metadata: safeMeta,
        prevHash,
        entryHash,
        createdAt,
      });
    });

    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async listForDocument(
    documentId: Types.ObjectId | string,
    includeRawIp = false,
    limit = 50,
  ) {
    const docId =
      documentId instanceof Types.ObjectId
        ? documentId
        : new Types.ObjectId(documentId);
    const items = await this.auditModel
      .find({ documentId: docId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(Math.min(Math.max(limit, 1), 100))
      .lean()
      .exec();

    return items.map((entry) => ({
      id: entry._id.toString(),
      action: entry.action,
      actorRole: entry.actorRole,
      actorLabel: entry.actorLabel ?? null,
      side: entry.side ?? null,
      reason: entry.reason ?? null,
      denialReason: entry.denialReason ?? null,
      watermarkApplied: Boolean(entry.watermarkApplied),
      ipAddress: includeRawIp
        ? (entry.ipAddress ?? null)
        : maskIpAddress(entry.ipAddress),
      createdAt: entry.createdAt,
      entryHashShort: entry.entryHash?.slice(0, 12) ?? null,
    }));
  }

  async adminList(query: {
    purpose?: string;
    contextId?: string;
    action?: string;
    actorRole?: string;
    page?: number;
    limit?: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (query.purpose && query.purpose !== 'ALL') {
      filter.purpose = query.purpose;
    }
    if (query.contextId?.trim()) {
      filter.contextId = query.contextId.trim();
    }
    if (query.action && query.action !== 'ALL') {
      filter.action = query.action;
    }
    if (query.actorRole && query.actorRole !== 'ALL') {
      filter.actorRole = query.actorRole;
    }

    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query.limit || 25)));
    const skip = (page - 1) * limit;

    const [items, total] = await Promise.all([
      this.auditModel
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.auditModel.countDocuments(filter),
    ]);

    return {
      items: items.map((entry) => ({
        id: entry._id.toString(),
        documentId: entry.documentId ? entry.documentId.toString() : null,
        ownerUserId: entry.ownerUserId ? entry.ownerUserId.toString() : null,
        actorUserId: entry.actorUserId ? entry.actorUserId.toString() : null,
        actorRole: entry.actorRole,
        actorLabel: entry.actorLabel ?? null,
        action: entry.action,
        purpose: entry.purpose,
        contextId: entry.contextId,
        side: entry.side ?? null,
        reason: entry.reason ?? null,
        denialReason: entry.denialReason ?? null,
        watermarkApplied: Boolean(entry.watermarkApplied),
        ipAddress: entry.ipAddress ?? null,
        prevHash: entry.prevHash,
        entryHash: entry.entryHash,
        createdAt: entry.createdAt,
      })),
      total,
      page,
      limit,
    };
  }

  async verifyChain(limit = 500): Promise<{
    valid: boolean;
    checkedCount: number;
    brokenAtId: string | null;
    checkedAt: string;
  }> {
    const records = await this.auditModel
      .find({})
      .sort({ createdAt: 1, _id: 1 })
      .limit(Math.min(Math.max(limit, 1), 2000))
      .lean()
      .exec();

    let expectedPrev = 'GENESIS';
    for (const rec of records) {
      if (rec.prevHash !== expectedPrev) {
        return {
          valid: false,
          checkedCount: records.length,
          brokenAtId: rec._id.toString(),
          checkedAt: new Date().toISOString(),
        };
      }
      const recomputed = computeAuditEntryHash(rec.prevHash, {
        documentId: rec.documentId ? rec.documentId.toString() : null,
        ownerUserId: rec.ownerUserId ? rec.ownerUserId.toString() : null,
        actorUserId: rec.actorUserId ? rec.actorUserId.toString() : null,
        actorRole: rec.actorRole,
        action: rec.action,
        purpose: rec.purpose,
        contextId: rec.contextId,
        side: rec.side ?? null,
        reason: rec.reason ?? null,
        denialReason: rec.denialReason ?? null,
        watermarkApplied: Boolean(rec.watermarkApplied),
        createdAtIso: new Date(rec.createdAt).toISOString(),
      });
      if (recomputed !== rec.entryHash) {
        return {
          valid: false,
          checkedCount: records.length,
          brokenAtId: rec._id.toString(),
          checkedAt: new Date().toISOString(),
        };
      }
      expectedPrev = rec.entryHash;
    }

    return {
      valid: true,
      checkedCount: records.length,
      brokenAtId: null,
      checkedAt: new Date().toISOString(),
    };
  }

  async getAdminStats(): Promise<{
    totalLogs: number;
    viewGrantedCount: number;
    viewDeniedCount: number;
    last24hDeniedCount: number;
    purgedAutoCount: number;
    purgedByUserCount: number;
  }> {
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [
      totalLogs,
      viewGrantedCount,
      viewDeniedCount,
      last24hDeniedCount,
      purgedAutoCount,
      purgedByUserCount,
    ] = await Promise.all([
      this.auditModel.countDocuments({}),
      this.auditModel.countDocuments({
        action: IdentityAuditAction.ViewGranted,
      }),
      this.auditModel.countDocuments({
        action: IdentityAuditAction.ViewDenied,
      }),
      this.auditModel.countDocuments({
        action: IdentityAuditAction.ViewDenied,
        createdAt: { $gte: since24h },
      }),
      this.auditModel.countDocuments({
        action: IdentityAuditAction.PurgedAuto,
      }),
      this.auditModel.countDocuments({
        action: IdentityAuditAction.PurgedByUser,
      }),
    ]);

    return {
      totalLogs,
      viewGrantedCount,
      viewDeniedCount,
      last24hDeniedCount,
      purgedAutoCount,
      purgedByUserCount,
    };
  }
}
