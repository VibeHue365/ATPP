import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from 'crypto';
import sharp from 'sharp';

const ENVELOPE_V2_HEADER = Buffer.from('TAGO_ENV_V2:');
const LEGACY_V1_HEADER = Buffer.from('TAGO_ENC_V1:');
const AUTH_TAG_LEN = 16;
const IV_LEN = 12;

export interface WrappedDek {
  dek: Buffer;
  keyId: string;
  encryptedDek: string;
}

export interface NormalizedImageResult {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  sha256: string;
  width?: number;
  height?: number;
}

@Injectable()
export class IdentityCryptoService {
  private readonly logger = new Logger(IdentityCryptoService.name);
  private warnedFallback = false;

  constructor(private readonly configService: ConfigService) {}

  getActiveKeyId(): string {
    return (
      this.configService.get<string>('IDENTITY_MASTER_KEY_ID')?.trim() || 'v1'
    );
  }

  private getKek(keyId?: string): Buffer {
    const activeId = this.getActiveKeyId();
    const targetId = keyId?.trim() || activeId;
    const activeMaster = this.configService
      .get<string>('IDENTITY_MASTER_KEY')
      ?.trim();
    const env = (
      this.configService.get<string>('NODE_ENV') ?? 'development'
    ).toLowerCase();
    const isStrict = env === 'production' || env === 'staging';

    if (targetId !== activeId) {
      const prevMap = this.parsePreviousMasterKeys();
      const prevSecret = prevMap.get(targetId);
      if (prevSecret) {
        return createHash('sha256').update(prevSecret).digest();
      }
    }

    if (activeMaster && activeMaster.length >= 16) {
      if (isStrict && activeMaster.length < 32) {
        throw new Error(
          'IDENTITY_MASTER_KEY must be at least 32 characters in production/staging',
        );
      }
      return createHash('sha256').update(activeMaster).digest();
    }

    if (isStrict) {
      throw new Error(
        'IDENTITY_MASTER_KEY is required in production/staging environments',
      );
    }

    const devSeed =
      this.configService.get<string>('IDENTITY_FINGERPRINT_SECRET')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim() ||
      'dev-only-ephemeral-identity-key';

    if (!this.warnedFallback) {
      this.warnedFallback = true;
      this.logger.warn(
        'IDENTITY_MASTER_KEY is not set; using derived development fallback key for IdentityCryptoService.',
      );
    }

    return createHash('sha256').update(devSeed).digest();
  }

  private parsePreviousMasterKeys(): Map<string, string> {
    const map = new Map<string, string>();
    const raw = this.configService
      .get<string>('IDENTITY_PREVIOUS_MASTER_KEYS')
      ?.trim();
    if (!raw) return map;

    if (raw.startsWith('{')) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) {
            map.set(k.trim(), v.trim());
          }
        }
        return map;
      } catch {
        return map;
      }
    }

    for (const pair of raw.split(',')) {
      const idx = pair.indexOf(':');
      if (idx > 0) {
        const k = pair.slice(0, idx).trim();
        const v = pair.slice(idx + 1).trim();
        if (k && v) map.set(k, v);
      }
    }
    return map;
  }

  private getLegacyKey(): Buffer {
    const rawSecret =
      this.configService.get<string>('IDENTITY_FINGERPRINT_SECRET')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim();
    const env = (
      this.configService.get<string>('NODE_ENV') ?? 'development'
    ).toLowerCase();
    const isStrict = env === 'production' || env === 'staging';

    if (!rawSecret) {
      if (isStrict) {
        throw new Error(
          'IDENTITY_FINGERPRINT_SECRET or JWT_SECRET is required to decrypt legacy CCCD records in production/staging',
        );
      }
      return createHash('sha256')
        .update('tago-cccd-default-secret-key')
        .digest();
    }
    return createHash('sha256').update(rawSecret).digest();
  }

  generateDek(): WrappedDek {
    const dek = randomBytes(32);
    const keyId = this.getActiveKeyId();
    const encryptedDek = this.wrapDek(dek, keyId);
    return { dek, keyId, encryptedDek };
  }

  wrapDek(dek: Buffer, keyId = this.getActiveKeyId()): string {
    const kek = this.getKek(keyId);
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', kek, iv);
    const encrypted = Buffer.concat([cipher.update(dek), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  unwrapDek(encryptedDek: string | null | undefined, keyId?: string): Buffer {
    if (!encryptedDek) {
      throw new ForbiddenException(
        'Khóa giải mã đã bị hủy (Crypto-shredding) theo chính sách bảo mật.',
      );
    }
    const parts = encryptedDek.split(':');
    if (parts.length !== 3) {
      throw new BadRequestException('Định dạng khóa giải mã không hợp lệ.');
    }
    const [ivB64, tagB64, ctB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(ctB64, 'base64');
    const kek = this.getKek(keyId);
    const decipher = createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  encryptBufferWithDek(plain: Buffer, dek: Buffer): Buffer {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return Buffer.concat([ENVELOPE_V2_HEADER, iv, authTag, encrypted]);
  }

  decryptBuffer(
    payload: Buffer,
    encryption?: { keyId?: string | null; encryptedDek?: string | null } | null,
  ): Buffer {
    if (
      payload.length > ENVELOPE_V2_HEADER.length + IV_LEN + AUTH_TAG_LEN &&
      payload.subarray(0, ENVELOPE_V2_HEADER.length).equals(ENVELOPE_V2_HEADER)
    ) {
      const dek = this.unwrapDek(
        encryption?.encryptedDek,
        encryption?.keyId ?? undefined,
      );
      const offset = ENVELOPE_V2_HEADER.length;
      const iv = payload.subarray(offset, offset + IV_LEN);
      const authTag = payload.subarray(
        offset + IV_LEN,
        offset + IV_LEN + AUTH_TAG_LEN,
      );
      const ciphertext = payload.subarray(offset + IV_LEN + AUTH_TAG_LEN);
      const decipher = createDecipheriv('aes-256-gcm', dek, iv);
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }

    if (
      payload.length > LEGACY_V1_HEADER.length + IV_LEN + AUTH_TAG_LEN &&
      payload.subarray(0, LEGACY_V1_HEADER.length).equals(LEGACY_V1_HEADER)
    ) {
      const offset = LEGACY_V1_HEADER.length;
      const iv = payload.subarray(offset, offset + IV_LEN);
      const authTag = payload.subarray(
        offset + IV_LEN,
        offset + IV_LEN + AUTH_TAG_LEN,
      );
      const ciphertext = payload.subarray(offset + IV_LEN + AUTH_TAG_LEN);
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.getLegacyKey(),
        iv,
      );
      decipher.setAuthTag(authTag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }

    // Historical unencrypted file (e.g. legacy KYC before IdentityModule migration)
    return payload;
  }

  encryptTextWithDek(plainText: string, dek: Buffer): string {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    const encrypted = Buffer.concat([
      cipher.update(Buffer.from(plainText, 'utf8')),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  decryptTextWithDek(cipherText: string, dek: Buffer): string {
    const parts = cipherText.split(':');
    if (parts.length !== 3) {
      throw new BadRequestException('Dữ liệu mã hóa không hợp lệ.');
    }
    const [ivB64, tagB64, ctB64] = parts;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      dek,
      Buffer.from(ivB64, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const plain = Buffer.concat([
      decipher.update(Buffer.from(ctB64, 'base64')),
      decipher.final(),
    ]);
    return plain.toString('utf8');
  }

  maskIdNumber(raw?: string | null): string | null {
    const clean = raw?.trim() || '';
    if (!clean) return null;
    if (clean.length >= 8) {
      return `${clean.slice(0, 3)}${'*'.repeat(Math.max(4, clean.length - 6))}${clean.slice(-3)}`;
    }
    return '******';
  }

  computeIdentityFingerprint(rawIdNumber: string): {
    keyId: string;
    value: string;
  } {
    const secret =
      this.configService.get<string>('IDENTITY_FINGERPRINT_SECRET')?.trim() ||
      this.configService.get<string>('IDENTITY_MASTER_KEY')?.trim() ||
      this.configService.get<string>('JWT_SECRET')?.trim() ||
      'dev-only-identity-fingerprint-secret';
    const keyId =
      this.configService.get<string>('IDENTITY_FINGERPRINT_KEY_ID')?.trim() ||
      'v1';
    const normalized = rawIdNumber.trim().toUpperCase();
    return {
      keyId,
      value: createHmac('sha256', secret).update(normalized).digest('hex'),
    };
  }

  hasValidImageMagicBytes(buffer: Buffer, mimeType?: string): boolean {
    if (!buffer || buffer.length < 12) return false;
    const isJpeg =
      buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isPng =
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    const isWebp =
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP';

    if (!isJpeg && !isPng && !isWebp) return false;
    if (!mimeType) return true;
    const lower = mimeType.toLowerCase();
    if (lower === 'image/jpeg' || lower === 'image/jpg') return isJpeg;
    if (lower === 'image/png') return isPng;
    if (lower === 'image/webp') return isWebp;
    return isJpeg || isPng || isWebp;
  }

  /**
   * Strips EXIF / GPS camera metadata by re-encoding without calling `.withMetadata()`,
   * auto-orients pixels, and returns SHA-256 of the clean buffer.
   */
  async stripExifAndNormalize(
    buffer: Buffer,
    declaredMimeType?: string,
  ): Promise<NormalizedImageResult> {
    if (!this.hasValidImageMagicBytes(buffer, declaredMimeType)) {
      throw new UnsupportedMediaTypeException(
        'Ảnh CCCD không đúng định dạng JPG, PNG hoặc WEBP hợp lệ.',
      );
    }

    const rotated = sharp(buffer, {
      failOn: 'none',
      limitInputPixels: 25_000_000,
    })
      .rotate()
      .resize({
        width: 2400,
        height: 2400,
        fit: 'inside',
        withoutEnlargement: true,
      });
    const meta = await rotated.metadata().catch(() => undefined);

    const lower = (declaredMimeType || '').toLowerCase();
    let outBuffer: Buffer;
    let outMime = 'image/jpeg';
    let outExt = '.jpg';

    if (lower === 'image/png') {
      outBuffer = await rotated.png({ compressionLevel: 8 }).toBuffer();
      outMime = 'image/png';
      outExt = '.png';
    } else if (lower === 'image/webp') {
      outBuffer = await rotated.webp({ quality: 92 }).toBuffer();
      outMime = 'image/webp';
      outExt = '.webp';
    } else {
      outBuffer = await rotated.jpeg({ quality: 92, mozjpeg: false }).toBuffer();
    }

    const cleanMeta = await sharp(outBuffer, { failOn: 'none' })
      .metadata()
      .catch(() => meta);

    return {
      buffer: outBuffer,
      mimeType: outMime,
      extension: outExt,
      sha256: createHash('sha256').update(outBuffer).digest('hex'),
      width: cleanMeta?.width ?? meta?.width,
      height: cleanMeta?.height ?? meta?.height,
    };
  }
}
