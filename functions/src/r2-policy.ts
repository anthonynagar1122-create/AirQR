export type R2UploadPurpose = 'menu_image' | 'restaurant_logo' | 'restaurant_document';

const extensions: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export function extensionForR2ContentType(contentType: string): string | null {
  return extensions[contentType.toLowerCase()] ?? null;
}

export function validateR2Upload(input: {
  purpose: string;
  contentType: string;
  byteSize: number;
  maxBytes: number;
}): string | null {
  if (!Number.isSafeInteger(input.byteSize) || input.byteSize < 1 || input.byteSize > input.maxBytes) {
    return 'File size must be between 1 byte and 10 MB';
  }
  if (!extensionForR2ContentType(input.contentType)) {
    return 'Only JPEG, PNG, WebP and PDF files are supported';
  }
  if (!['menu_image', 'restaurant_logo', 'restaurant_document'].includes(input.purpose)) {
    return 'Invalid file purpose';
  }
  if ((input.purpose === 'menu_image' || input.purpose === 'restaurant_logo') &&
      input.contentType === 'application/pdf') {
    return 'Menu and restaurant logo uploads must be an image';
  }
  return null;
}

export function safeR2Filename(value: unknown): string {
  const withoutPathSeparators = String(value ?? 'upload')
    .replaceAll('/', '_')
    .replaceAll('\\', '_');
  const withoutControls = Array.from(withoutPathSeparators)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('');
  return withoutControls.trim().slice(0, 180) || 'upload';
}

export function buildR2ObjectKey(
  restaurantId: string,
  purpose: R2UploadPurpose,
  fileId: string,
  extension: string,
): string {
  return 'restaurants/' + restaurantId + '/' + purpose + '/' + fileId + '.' + extension;
}
