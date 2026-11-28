import { neonApi, jsonBody } from './neon-client';

type UploadInit = {
  fileId: string;
  objectKey: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
};

export async function uploadMenuImage(
  restaurantId: string,
  menuItemId: string,
  file: File,
): Promise<string> {
  const init = await neonApi<UploadInit>('/api/storage/uploads/init', {
    method: 'POST',
    body: jsonBody({
      restaurantId,
      originalFilename: file.name,
      contentType: file.type,
      byteSize: file.size,
      purpose: 'menu_image',
      entityId: menuItemId,
    }),
  });

  const uploaded = await fetch(init.uploadUrl, {
    method: init.method,
    headers: init.headers,
    body: file,
  });
  if (!uploaded.ok) {
    throw new Error('Cloudflare R2 upload failed (' + uploaded.status + '). Check the bucket CORS policy and try again.');
  }

  await neonApi('/api/storage/uploads/' + encodeURIComponent(init.fileId) + '/complete', {
    method: 'POST',
    body: '{}',
  });
  return init.objectKey;
}

export async function getPrivateFileUrl(fileId: string): Promise<string> {
  const result = await neonApi<{ url: string }>('/api/storage/files/' + encodeURIComponent(fileId) + '/url');
  return result.url;
}
