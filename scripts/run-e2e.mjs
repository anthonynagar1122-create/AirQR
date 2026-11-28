import { spawn } from 'node:child_process';

const configured = Boolean((process.env.FIREBASE_API_KEY || process.env.VITE_FIREBASE_API_KEY) && (process.env.FIREBASE_APP_ID || process.env.VITE_FIREBASE_APP_ID));

if (!configured) {
  const reference = process.env.E2E_FIREBASE_CONFIG_SOURCE || 'https://airqr-three.vercel.app/';
  const response = await fetch(reference);
  if (!response.ok) throw new Error('Could not load AirQR production app to resolve its public Firebase web config.');
  const html = await response.text();
  const assets = [...html.matchAll(/<script[^>]+src=["']([^"']+)/g)]
    .map((match) => new URL(match[1], reference).href);
  let bundle = '';
  for (const asset of assets) {
    const assetResponse = await fetch(asset);
    if (assetResponse.ok) bundle += await assetResponse.text();
  }
  const apiKey = bundle.match(/AIza[0-9A-Za-z_-]{30,}/)?.[0];
  const appId = bundle.match(/1:439405628360:web:[0-9a-f]+/i)?.[0];
  if (!apiKey || !appId) {
    throw new Error('Firebase web config was not found in production assets. Set FIREBASE_API_KEY and FIREBASE_APP_ID explicitly.');
  }
  process.env.FIREBASE_API_KEY = apiKey;
  process.env.FIREBASE_APP_ID = appId;
}

process.env.FIREBASE_AUTH_DOMAIN ||= 'airqr-b6e0e.firebaseapp.com';
process.env.FIREBASE_PROJECT_ID ||= 'airqr-b6e0e';
process.env.FIREBASE_STORAGE_BUCKET ||= 'airqr-b6e0e.firebasestorage.app';
process.env.FIREBASE_MESSAGING_SENDER_ID ||= '439405628360';

const command = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(command, ['playwright', 'test', '--workers=1'], {
  stdio: 'inherit',
  env: process.env,
  shell: process.platform === 'win32',
});

child.on('error', (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
