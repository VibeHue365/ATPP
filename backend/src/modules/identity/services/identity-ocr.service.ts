import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { IdentityOcrSummaryStatus } from '../schemas/identity-document.schema';

export interface IdentityOcrAnalysisResult {
  ocrStatus: IdentityOcrSummaryStatus;
  confidence: number | null;
  detectedIdNumber: string | null;
  detectedFullName: string | null;
  warnings: string[];
  rawTextAvailable: boolean;
}

@Injectable()
export class IdentityOcrService {
  constructor(private readonly config: ConfigService) {}

  async analyzeCccdImage(
    rawBuffer: Buffer,
    options?: {
      side?: 'front' | 'back';
      expectedFullName?: string | null;
    },
  ): Promise<IdentityOcrAnalysisResult> {
    const side = options?.side ?? 'front';
    const expectedFullName = options?.expectedFullName?.trim() || null;

    const maxWidth = Number(
      this.config.get<string>('OCR_PREPROCESS_WIDTH', '1400'),
    );
    const resizedGrayBuffer = await sharp(rawBuffer, { failOn: 'none' })
      .rotate()
      .resize({
        width: Number.isFinite(maxWidth) && maxWidth > 400 ? maxWidth : 1400,
        withoutEnlargement: true,
      })
      .grayscale()
      .toBuffer();

    const [stats, blur, preprocessed] = await Promise.all([
      sharp(resizedGrayBuffer).stats(),
      this.blurScore(resizedGrayBuffer),
      sharp(resizedGrayBuffer)
        .normalise()
        .sharpen()
        .jpeg({ quality: 90, mozjpeg: false })
        .toBuffer(),
    ]);

    const luminance = (stats.channels[0]?.mean ?? 128) / 255;
    const contrast = stats.channels[0]?.stdev ?? 64;

    const minLuminance = Number(
      this.config.get<string>('OCR_MIN_LUMINANCE', '0.2'),
    );
    const maxLuminance = Number(
      this.config.get<string>('OCR_MAX_LUMINANCE', '0.98'),
    );
    const minContrast = Number(
      this.config.get<string>('OCR_MIN_CONTRAST', '18'),
    );
    const blurThreshold = Number(
      this.config.get<string>('OCR_BLUR_THRESHOLD', '15'),
    );

    const warnings: string[] = [];
    if (luminance < minLuminance) warnings.push('IMAGE_TOO_DARK');
    if (luminance > maxLuminance) warnings.push('IMAGE_TOO_BRIGHT');
    if (contrast < minContrast) warnings.push('IMAGE_LOW_CONTRAST');
    if (blur < blurThreshold) warnings.push('IMAGE_BLURRY');

    const url = this.config.get<string>('OCR_SERVICE_URL')?.trim();
    if (!url) {
      warnings.push('OCR_SERVICE_UNCONFIGURED');
      const isBadQuality = luminance < minLuminance || blur < blurThreshold;
      return {
        ocrStatus: isBadQuality
          ? IdentityOcrSummaryStatus.OcrFailed
          : IdentityOcrSummaryStatus.NeedsManualReview,
        confidence: null,
        detectedIdNumber: null,
        detectedFullName: null,
        warnings,
        rawTextAvailable: false,
      };
    }

    try {
      const remote = await this.callRemoteOcr(url, preprocessed);
      const isFront = side === 'front';
      const match12 = remote.text.match(/(?<!\d)\d{12}(?!\d)/);
      const match9 = remote.text.match(/(?<!\d)\d{9}(?!\d)/);
      const detectedIdNumber = isFront
        ? (match12?.[0] ?? match9?.[0] ?? null)
        : null;

      if (!remote.text || !remote.text.trim()) {
        warnings.push('OCR_TEXT_EMPTY');
      }
      if (isFront && !detectedIdNumber) {
        warnings.push('OCR_ID_NUMBER_NOT_FOUND');
      }
      if (detectedIdNumber && detectedIdNumber.length === 12) {
        const provinceCode = parseInt(detectedIdNumber.slice(0, 3), 10);
        const genderCentury = parseInt(detectedIdNumber.charAt(3), 10);
        if (provinceCode < 1 || provinceCode > 96 || Number.isNaN(genderCentury)) {
          warnings.push('ID_NUMBER_INCONSISTENT');
        }
      }

      const linesText =
        remote.lines && remote.lines.length > 0
          ? remote.lines.map((l) => l.text)
          : remote.text.split('\n');
      const detectedFullName = isFront ? this.extractFullName(linesText) : null;

      if (expectedFullName && isFront && detectedFullName) {
        const sim = this.compareNames(expectedFullName, detectedFullName);
        if (sim < 0.6) warnings.push('OWNER_NAME_MISMATCH');
        else if (sim < 0.8) warnings.push('OWNER_NAME_UNCERTAIN');
      }

      const confThreshold = Number(
        this.config.get<string>('OCR_CONFIDENCE_THRESHOLD', '0.65'),
      );
      if (remote.confidence < confThreshold) {
        warnings.push('OCR_LOW_CONFIDENCE');
      }

      const hasHeavy =
        luminance < minLuminance ||
        blur < blurThreshold ||
        warnings.includes('OCR_TEXT_EMPTY');
      const hasSoft =
        warnings.includes('OWNER_NAME_MISMATCH') ||
        warnings.includes('OWNER_NAME_UNCERTAIN') ||
        warnings.includes('OCR_ID_NUMBER_NOT_FOUND') ||
        warnings.includes('ID_NUMBER_INCONSISTENT') ||
        warnings.includes('IMAGE_TOO_BRIGHT') ||
        warnings.includes('IMAGE_LOW_CONTRAST') ||
        remote.confidence < confThreshold;

      const ocrStatus = hasHeavy
        ? IdentityOcrSummaryStatus.OcrFailed
        : hasSoft
          ? IdentityOcrSummaryStatus.NeedsManualReview
          : IdentityOcrSummaryStatus.OcrPassed;

      return {
        ocrStatus,
        confidence: remote.confidence,
        detectedIdNumber,
        detectedFullName,
        warnings,
        rawTextAvailable: true,
      };
    } catch {
      warnings.push('OCR_SERVICE_UNAVAILABLE');
      return {
        ocrStatus: IdentityOcrSummaryStatus.NeedsManualReview,
        confidence: null,
        detectedIdNumber: null,
        detectedFullName: null,
        warnings,
        rawTextAvailable: false,
      };
    }
  }

  private async callRemoteOcr(
    url: string,
    buffer: Buffer,
  ): Promise<{
    text: string;
    confidence: number;
    lines?: Array<{ text: string; confidence: number }>;
  }> {
    const form = new FormData();
    form.append(
      'file',
      new Blob([Uint8Array.from(buffer)], { type: 'image/jpeg' }),
      'cccd.jpg',
    );
    const timeoutMs = Number(
      this.config.get<string>('IDENTITY_OCR_TIMEOUT_MS', '12000'),
    );
    const response = await fetch(`${url.replace(/\/$/, '')}/ocr`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(
        Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 12000,
      ),
    });
    if (!response.ok) {
      throw new Error(`OCR returned ${response.status}`);
    }
    const data = (await response.json()) as {
      text?: string;
      confidence?: number;
      lines?: Array<{ text: string; confidence: number }>;
    };
    return {
      text: typeof data.text === 'string' ? data.text : '',
      confidence: typeof data.confidence === 'number' ? data.confidence : 0,
      lines: Array.isArray(data.lines) ? data.lines : [],
    };
  }

  private async blurScore(buffer: Buffer): Promise<number> {
    try {
      const { channels } = await sharp(buffer)
        .resize({ width: 800, withoutEnlargement: true })
        .grayscale()
        .convolve({
          width: 3,
          height: 3,
          kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0],
          scale: 1,
          offset: 128,
        })
        .stats();
      return (channels[0]?.stdev ?? 0) ** 2;
    } catch {
      return 100;
    }
  }

  private stripAccents(value: string): string {
    return value
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, (ch) => (ch === 'Đ' ? 'D' : 'd'));
  }

  private normalizeName(value: string): string {
    return this.stripAccents(value)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  private compareNames(a: string, b: string): number {
    const na = this.normalizeName(a);
    const nb = this.normalizeName(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1.0;
    const m = na.length;
    const n = nb.length;
    const dp: number[][] = [];
    for (let i = 0; i <= m; i++) dp[i] = [i];
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = na[i - 1] === nb[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost,
        );
      }
    }
    return Math.max(0, 1 - dp[m][n] / Math.max(m, n, 1));
  }

  private extractFullName(lines: string[]): string | null {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      const plain = this.stripAccents(line).toLowerCase();
      if (/ho\s*va\s*ten|full\s*name|ho\s*ten/i.test(plain)) {
        const parts = line.split(/[:\/\-]/);
        const after = parts[parts.length - 1].trim();
        const afterWords = after
          .split(/\s+/)
          .filter((w) => /^[A-Z\u00C0-\u1EF9]{2,}$/u.test(w));
        if (afterWords.length >= 2) {
          return afterWords.join(' ');
        }
        for (let j = i + 1; j < Math.min(lines.length, i + 4); j++) {
          const aheadLine = lines[j].trim();
          const aheadPlain = this.stripAccents(aheadLine).toLowerCase();
          if (
            /ngay\s*sinh|date\s*of\s*birth|sinh\s*ngay|gioi\s*tinh|sex/i.test(
              aheadPlain,
            )
          ) {
            break;
          }
          const nameWords = aheadLine
            .split(/\s+/)
            .filter((w) => /^[A-Z\u00C0-\u1EF9]{2,}$/u.test(w));
          if (nameWords.length >= 2) {
            return nameWords.join(' ');
          }
        }
      }
    }
    return null;
  }
}
