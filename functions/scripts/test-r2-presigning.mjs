import assert from 'node:assert/strict';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const accountId = '1e80a967148b02852d23bab933c93973';
const bucket = 'airqr';
const key = 'restaurants/test/menu_image/test-image.png';
const client = new S3Client({
  region: 'auto',
  endpoint: 'https://' + accountId + '.r2.cloudflarestorage.com',
  credentials: { accessKeyId: 'test-access-key', secretAccessKey: 'test-secret-key-not-real' },
});

const put = await getSignedUrl(client, new PutObjectCommand({
  Bucket: bucket, Key: key, ContentType: 'image/png',
}), { expiresIn: 300 });
const get = await getSignedUrl(client, new GetObjectCommand({
  Bucket: bucket, Key: key,
}), { expiresIn: 900 });

for (const signedUrl of [put, get]) {
  const url = new URL(signedUrl);
  assert.equal(url.hostname, bucket + '.' + accountId + '.r2.cloudflarestorage.com');
  assert.equal(url.pathname, '/' + key);
  assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.ok(url.searchParams.get('X-Amz-Signature'));
}
assert.equal(new URL(put).searchParams.get('X-Amz-Expires'), '300');
assert.equal(new URL(get).searchParams.get('X-Amz-Expires'), '900');
console.log('R2_PRESIGNED_PUT_GET_TESTS_PASSED');
