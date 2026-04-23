import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { BadRequestException } from '@nestjs/common';

/** Max upload size per file — 15 MB covers typical hi-res JPEG/PNG + headroom. */
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

/**
 * MIME types accepted at the transport layer. Real content-type is verified
 * again by magic-byte sniffing in MediaAssetsService before storage — a
 * client can lie about the Content-Type header, but not about the file body.
 */
export const ALLOWED_UPLOAD_MIME_TYPES = new Set<string>([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

/** Magic-byte prefixes for the allowed image formats. */
const MAGIC_BYTES: Array<{ mime: string; prefix: readonly number[] }> = [
  { mime: 'image/jpeg', prefix: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', prefix: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { mime: 'image/webp', prefix: [0x52, 0x49, 0x46, 0x46] }, // "RIFF", followed by size + "WEBP" at offset 8
  { mime: 'image/gif', prefix: [0x47, 0x49, 0x46, 0x38] },
];

/**
 * Verify a file buffer against its claimed MIME type by inspecting the
 * first bytes. Returns the detected real MIME, or null if the buffer
 * doesn't match any allowed format.
 */
export function detectImageMime(buffer: Buffer): string | null {
  for (const entry of MAGIC_BYTES) {
    if (buffer.length < entry.prefix.length) continue;
    const matches = entry.prefix.every((byte, idx) => buffer[idx] === byte);
    if (!matches) continue;

    if (entry.mime === 'image/webp') {
      // WEBP has "RIFF" + 4 bytes size + "WEBP" at offset 8
      if (buffer.length < 12) return null;
      if (
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      ) {
        return 'image/webp';
      }
      continue;
    }

    return entry.mime;
  }
  return null;
}

/**
 * Multer options for the media upload endpoint. Enforces size + MIME at
 * the transport layer. The service layer re-verifies via magic bytes, so
 * a forged Content-Type header still fails to store anything.
 */
export const MEDIA_UPLOAD_OPTIONS: MulterOptions = {
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(file.mimetype)) {
      callback(
        new BadRequestException(
          `Nem támogatott fájltípus: ${file.mimetype}. Engedélyezett: JPEG, PNG, WebP, GIF.`,
        ),
        false,
      );
      return;
    }
    callback(null, true);
  },
};
