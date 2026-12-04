import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import sharp from 'sharp';

export interface IdentityWatermarkOptions {
  viewerLabel: string;
  contextLabel: string;
  viewedAt?: Date;
}

const MAX_INPUT_PIXELS = 25_000_000;
const MIN_WATERMARK_WIDTH = 800;

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

@Injectable()
export class IdentityWatermarkService {
  private readonly logger = new Logger(IdentityWatermarkService.name);

  async applyWatermark(
    imageBuffer: Buffer,
    options: IdentityWatermarkOptions,
  ): Promise<Buffer> {
    const viewedAt = options.viewedAt ?? new Date();
    const timestamp = viewedAt.toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const viewer = escapeXml(
      (options.viewerLabel || 'AUTHORIZED').slice(0, 42),
    );
    const context = escapeXml((options.contextLabel || 'TAGO-ID').slice(0, 32));
    const timeEsc = escapeXml(timestamp);

    try {
      // Normalize orientation and upscale tiny images so the SVG composite
      // ALWAYS matches the exact pixel dimensions and remains readable.
      const basePipeline = sharp(imageBuffer, {
        failOn: 'none',
        limitInputPixels: MAX_INPUT_PIXELS,
      }).rotate();
      const rawMeta = await basePipeline.metadata();
      const srcWidth = rawMeta.width || MIN_WATERMARK_WIDTH;

      const workingBuffer =
        srcWidth < MIN_WATERMARK_WIDTH
          ? await basePipeline
              .resize({
                width: MIN_WATERMARK_WIDTH,
                withoutEnlargement: false,
              })
              .toBuffer()
          : await basePipeline.toBuffer();

      const meta = await sharp(workingBuffer, {
        failOn: 'none',
        limitInputPixels: MAX_INPUT_PIXELS,
      }).metadata();

      const width = meta.width || MIN_WATERMARK_WIDTH;
      const height = meta.height || Math.round(width * 0.63);
      const fontSizePrimary = Math.max(16, Math.round(width / 30));
      const fontSizeSub = Math.max(13, Math.round(width / 38));

      const line1 = `TAGO CONFIDENTIAL • DO NOT SHARE`;
      const line2 = `${viewer} • ${context} • ${timeEsc}`;

      const rows = [0.22, 0.5, 0.78];
      const textGroups = rows
        .map((ratio, idx) => {
          const cy = Math.round(height * ratio);
          const cx = Math.round(width * (idx % 2 === 0 ? 0.5 : 0.48));
          return `
            <g transform="translate(${cx}, ${cy}) rotate(-20)">
              <text
                x="0"
                y="0"
                text-anchor="middle"
                font-family="DejaVu Sans, Noto Sans, Arial, Helvetica, sans-serif"
                font-size="${fontSizePrimary}"
                font-weight="700"
                fill="#8E1B2E"
                fill-opacity="0.42"
                stroke="#FFFFFF"
                stroke-opacity="0.65"
                stroke-width="0.8"
                letter-spacing="1.1"
              >${line1}</text>
              <text
                x="0"
                y="${Math.round(fontSizePrimary * 1.28)}"
                text-anchor="middle"
                font-family="DejaVu Sans, Noto Sans, Arial, Helvetica, sans-serif"
                font-size="${fontSizeSub}"
                font-weight="700"
                fill="#0F172A"
                fill-opacity="0.45"
                stroke="#FFFFFF"
                stroke-opacity="0.6"
                stroke-width="0.7"
              >${line2}</text>
            </g>
          `;
        })
        .join('\n');

      const securityLines = `
        <line x1="0" y1="${Math.round(height * 0.35)}" x2="${width}" y2="${Math.round(height * 0.05)}" stroke="#8E1B2E" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="8 8" />
        <line x1="0" y1="${Math.round(height * 0.95)}" x2="${width}" y2="${Math.round(height * 0.65)}" stroke="#8E1B2E" stroke-opacity="0.16" stroke-width="1.2" stroke-dasharray="8 8" />
      `;

      const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
          ${securityLines}
          ${textGroups}
        </svg>
      `;

      return await sharp(workingBuffer, {
        failOn: 'none',
        limitInputPixels: MAX_INPUT_PIXELS,
      })
        .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
        .jpeg({ quality: 88, mozjpeg: false })
        .toBuffer();
    } catch (err) {
      this.logger.error(
        `SVG watermark failed (${err instanceof Error ? err.message : String(err)}); refusing to serve unwatermarked CCCD.`,
      );
      throw new InternalServerErrorException(
        'Không thể áp dụng lớp bảo vệ Watermark cho ảnh CCCD. Vui lòng thử lại sau.',
      );
    }
  }
}
