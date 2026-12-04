import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';

export interface IdentityWatermarkOptions {
  viewerLabel: string;
  contextLabel: string;
  viewedAt?: Date;
}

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
      const metadata = await sharp(imageBuffer, { failOn: 'none' }).metadata();
      const width = Math.max(320, metadata.width || 1000);
      const height = Math.max(220, metadata.height || 640);
      const fontSizePrimary = Math.max(13, Math.round(width / 34));
      const fontSizeSub = Math.max(11, Math.round(width / 42));

      const line1 = `TAGO CONFIDENTIAL • DO NOT SHARE`;
      const line2 = `${viewer} • ${context} • ${timeEsc}`;

      const rows = [0.22, 0.5, 0.78];
      const textGroups = rows
        .map((ratio, idx) => {
          const cy = Math.round(height * ratio);
          const cx = Math.round(width * (idx % 2 === 0 ? 0.5 : 0.48));
          return `
            <g transform="translate(${cx}, ${cy}) rotate(-22)">
              <text
                x="0"
                y="0"
                text-anchor="middle"
                font-family="Arial, Helvetica, sans-serif"
                font-size="${fontSizePrimary}"
                font-weight="700"
                fill="rgba(255,255,255,0.34)"
                stroke="rgba(15,23,42,0.42)"
                stroke-width="0.9"
                letter-spacing="1.2"
              >${line1}</text>
              <text
                x="0"
                y="${Math.round(fontSizePrimary * 1.25)}"
                text-anchor="middle"
                font-family="Arial, Helvetica, sans-serif"
                font-size="${fontSizeSub}"
                font-weight="600"
                fill="rgba(255,255,255,0.38)"
                stroke="rgba(15,23,42,0.45)"
                stroke-width="0.8"
              >${line2}</text>
            </g>
          `;
        })
        .join('\n');

      const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
          ${textGroups}
        </svg>
      `;

      return await sharp(imageBuffer, { failOn: 'none' })
        .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
        .jpeg({ quality: 88, mozjpeg: false })
        .toBuffer();
    } catch (err) {
      this.logger.warn(
        `SVG watermark failed (${err instanceof Error ? err.message : String(err)}); returning clean JPEG without failing view.`,
      );
      return sharp(imageBuffer, { failOn: 'none' })
        .jpeg({ quality: 88, mozjpeg: false })
        .toBuffer();
    }
  }
}
