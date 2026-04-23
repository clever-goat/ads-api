import { BadRequestException } from '@nestjs/common';
import {
  ALLOWED_UPLOAD_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  MEDIA_UPLOAD_OPTIONS,
  detectImageMime,
} from '../../../src/media-assets/media-upload.constants';

/** Helper: build a buffer from a byte sequence with trailing zero-padding. */
function magic(bytes: number[], length = 32): Buffer {
  const b = Buffer.alloc(length, 0);
  bytes.forEach((byte, i) => (b[i] = byte));
  return b;
}

describe('media-upload.constants', () => {
  describe('ALLOWED_UPLOAD_MIME_TYPES', () => {
    it('exactly covers the 4 image formats we accept', () => {
      expect([...ALLOWED_UPLOAD_MIME_TYPES].sort()).toEqual([
        'image/gif',
        'image/jpeg',
        'image/png',
        'image/webp',
      ]);
    });
  });

  describe('MAX_UPLOAD_BYTES', () => {
    it('is set to 15 MB', () => {
      expect(MAX_UPLOAD_BYTES).toBe(15 * 1024 * 1024);
    });
  });

  describe('detectImageMime', () => {
    it('recognises JPEG by 0xFF 0xD8 0xFF prefix', () => {
      expect(detectImageMime(magic([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    });

    it('recognises PNG by the full 8-byte signature', () => {
      expect(
        detectImageMime(magic([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
      ).toBe('image/png');
    });

    it('recognises GIF by "GIF8" prefix', () => {
      expect(detectImageMime(magic([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))).toBe(
        'image/gif',
      );
    });

    it('recognises WEBP (RIFF…WEBP) and not just any RIFF file', () => {
      // Valid WEBP: RIFF + 4 size bytes + "WEBP"
      const webp = Buffer.concat([
        Buffer.from('RIFF', 'ascii'),
        Buffer.from([0, 0, 0, 0]),
        Buffer.from('WEBP', 'ascii'),
        Buffer.alloc(20, 0),
      ]);
      expect(detectImageMime(webp)).toBe('image/webp');

      // RIFF + WAVE (audio) — must NOT match as an image
      const wave = Buffer.concat([
        Buffer.from('RIFF', 'ascii'),
        Buffer.from([0, 0, 0, 0]),
        Buffer.from('WAVE', 'ascii'),
        Buffer.alloc(20, 0),
      ]);
      expect(detectImageMime(wave)).toBeNull();
    });

    it('returns null for unknown / spoofed bytes', () => {
      expect(detectImageMime(Buffer.from('this is definitely not an image'))).toBeNull();
      expect(detectImageMime(magic([0x4d, 0x5a]))).toBeNull(); // DOS MZ header (exe)
    });

    it('returns null for buffers shorter than any prefix', () => {
      expect(detectImageMime(Buffer.from([0xff]))).toBeNull();
      expect(detectImageMime(Buffer.alloc(0))).toBeNull();
    });

    it('returns null for a RIFF-prefixed buffer shorter than the 12-byte WEBP header', () => {
      // RIFF + only 3 bytes after — not long enough to check WEBP marker
      expect(detectImageMime(Buffer.from('RIFF\0\0\0'))).toBeNull();
    });
  });

  describe('MEDIA_UPLOAD_OPTIONS.fileFilter', () => {
    const filter = MEDIA_UPLOAD_OPTIONS.fileFilter!;

    it('accepts whitelisted MIME types', () => {
      const cb = jest.fn();
      filter({} as any, { mimetype: 'image/png' } as any, cb);
      expect(cb).toHaveBeenCalledWith(null, true);
    });

    it('rejects non-whitelisted MIME types with a BadRequestException', () => {
      const cb = jest.fn();
      filter({} as any, { mimetype: 'application/pdf' } as any, cb);

      expect(cb).toHaveBeenCalledTimes(1);
      const [err, accepted] = cb.mock.calls[0];
      expect(err).toBeInstanceOf(BadRequestException);
      expect((err as Error).message).toMatch(/application\/pdf/);
      expect(accepted).toBe(false);
    });

    it('sets files:1 and fileSize:15MB limits', () => {
      expect(MEDIA_UPLOAD_OPTIONS.limits).toEqual({
        fileSize: MAX_UPLOAD_BYTES,
        files: 1,
      });
    });
  });
});
