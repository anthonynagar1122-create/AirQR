import { describe, expect, it } from 'vitest';
import {
  buildR2ObjectKey,
  extensionForR2ContentType,
  safeR2Filename,
  validateR2Upload,
} from '../../functions/src/r2-policy';

describe('Cloudflare R2 file policy', () => {
  it('allows supported image and PDF content types', () => {
    expect(extensionForR2ContentType('image/jpeg')).toBe('jpg');
    expect(extensionForR2ContentType('image/png')).toBe('png');
    expect(extensionForR2ContentType('image/webp')).toBe('webp');
    expect(extensionForR2ContentType('application/pdf')).toBe('pdf');
    expect(extensionForR2ContentType('image/svg+xml')).toBeNull();
  });

  it('rejects zero-byte, oversized and non-integer sizes', () => {
    const base = { purpose: 'menu_image', contentType: 'image/png', maxBytes: 10_485_760 };
    expect(validateR2Upload({ ...base, byteSize: 0 })).toContain('size');
    expect(validateR2Upload({ ...base, byteSize: 10_485_761 })).toContain('size');
    expect(validateR2Upload({ ...base, byteSize: 1.5 })).toContain('size');
  });

  it('only accepts known file purposes', () => {
    expect(validateR2Upload({
      purpose: 'unknown', contentType: 'image/png', byteSize: 100, maxBytes: 1000,
    })).toBe('Invalid file purpose');
  });

  it('does not allow PDFs for menu images or logos', () => {
    expect(validateR2Upload({
      purpose: 'menu_image', contentType: 'application/pdf', byteSize: 100, maxBytes: 1000,
    })).toContain('must be an image');
    expect(validateR2Upload({
      purpose: 'restaurant_logo', contentType: 'application/pdf', byteSize: 100, maxBytes: 1000,
    })).toContain('must be an image');
  });

  it('allows private restaurant documents as PDFs', () => {
    expect(validateR2Upload({
      purpose: 'restaurant_document', contentType: 'application/pdf', byteSize: 100, maxBytes: 1000,
    })).toBeNull();
  });

  it('strips path separators and control characters from original filenames', () => {
    const result = safeR2Filename('../menu\\dish\nphoto.png');
    expect(result).not.toContain('/');
    expect(result).not.toContain('\\');
    expect(result).not.toContain('\n');
  });

  it('generates restaurant- and purpose-scoped random object keys', () => {
    expect(buildR2ObjectKey('restaurant-1', 'menu_image', 'file-1', 'webp'))
      .toBe('restaurants/restaurant-1/menu_image/file-1.webp');
    expect(buildR2ObjectKey('restaurant-2', 'restaurant_document', 'file-2', 'pdf'))
      .toBe('restaurants/restaurant-2/restaurant_document/file-2.pdf');
  });
});
