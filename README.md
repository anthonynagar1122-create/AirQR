# AirQR — Restaurant OS

AirQR provides QR table ordering, kitchen tickets (KOT), live billing, UPI payment reporting, guest CRM, loyalty, staff roles and restaurant reports for Indian cafes and restaurants.

## Stack

- Frontend: React, TypeScript, Vite, React Router and Tailwind CSS.
- Authentication: Neon Auth.
- Application API: Neon Function airqr (Hono, Node.js 24).
- Operational data: Neon PostgreSQL (neondb), through role-checked API routes and optimistic version checks.
- Live updates: Neon Realtime sealed queries.
- File storage: private Cloudflare R2 bucket airqr; Neon stores file metadata in public.airqr_files.
- Hosting: Vercel for the web app; Neon for the API and database.

## Run locally

Install dependencies with npm install, then run npm run dev. The local web app uses http://localhost:5173.
Run npm run build for the TypeScript and Vite production build. Run npm run test:unit for privacy, request-policy and R2 file-policy tests.

The app uses the Neon project linked in .neon and configured in neon.ts. Public Vite values may be set as VITE_NEON_AUTH_URL, VITE_NEON_API_URL and VITE_NEON_REALTIME_URL; current project endpoints are provided as defaults in src/services/neon-client.ts. Never put database passwords, Neon management keys or R2 secret credentials in VITE_* variables.

## Product areas

| Area | Access | Features |
|---|---|---|
| Register / Login | Public | Restaurant owner registration and Neon Auth login |
| Dashboard | Owner, manager, waiter | Daily sales, live tables, waiter calls and recent payments |
| Tables | Owner, manager, waiter | Table states, bills, KOT, settlement and tokenized QR printing |
| Orders & Kitchen | All staff roles | KOT lifecycle and waiter calls |
| Guests | Owner, manager, waiter | CRM, visit history, loyalty, filters and CSV export |
| Menu | Owner, manager | Dishes, categories, availability and photos stored in private R2 |
| Loyalty | Owner, manager | Rules, points liability, grants, redemptions and transactions |
| Campaigns | Owner, manager | Customer segments and WhatsApp message preparation |
| Reports | Owner, manager | Sales, payment methods, taxes, staff and guest feedback |
| Staff | Owner | Role and account management |
| Settings | Owner | Restaurant profile, UPI, GST rate, review link, loyalty and account controls |
| Guest QR page | Anyone with a valid table QR | Menu, order, waiter call, bill, UPI intent and feedback |

## Architecture and security

The browser never reads private Postgres data directly. The Neon Function authenticates Neon Auth JWTs, checks active restaurant membership and role, validates requests and writes application state. Guest QR endpoints expose only allow-listed restaurant, menu and table projections. Table QR links include a cryptographically random per-table token; predictable legacy table-number paths are not public.

Guest requests are stored with durable status and processed by the Neon API. The operational data change and applied request status are committed together. Failed requests are retained for owner/manager review and retry. A one-minute Neon scheduled trigger recovers due requests and expired processing leases.

## Cloudflare R2 — private file storage

AirQR uses the Cloudflare R2 bucket airqr. Public Access must remain disabled. Neon Postgres stores file metadata (restaurant, uploader, purpose, object key, MIME type, byte size, status and expiry); file bytes are stored only in R2.

### Upload flow

1. An owner or manager selects a menu photo in Menu.
2. The browser asks the authenticated Neon Function for an upload URL.
3. The Function verifies restaurant membership and role, menu-item ownership, file purpose, MIME type and the 10 MB maximum. It creates a pending airqr_files row and returns a five-minute presigned R2 PUT URL.
4. The browser uploads directly to R2 using the signed Content-Type header.
5. The browser calls the completion route. The Function uses HeadObject to verify actual file size and content type before marking the metadata row uploaded and attaching the object key to the menu item.
6. Public guest menu responses receive only short-lived signed image URLs. The private object key is stripped from public responses.

Private document downloads are owner/manager-only and use short-lived signed GET URLs. Pending uploads expire. The daily R2 cleanup trigger is created but remains disabled until R2 credentials are configured; it removes expired incomplete uploads and orphaned/replaced menu photos.

### Cloudflare setup required to activate uploads

In Cloudflare Dashboard, open R2, then Manage R2 API Tokens, Create API token. Choose Object Read & Write and scope it to the airqr bucket only. Copy the Access Key ID and Secret Access Key once. Add these variables to Neon Dashboard, AirQR project, production branch, Functions, airqr, Environment variables:

R2_ACCOUNT_ID=1e80a967148b02852d23bab933c93973
R2_BUCKET_NAME=airqr
R2_ACCESS_KEY_ID=<bucket-scoped Access Key ID>
R2_SECRET_ACCESS_KEY=<bucket-scoped Secret Access Key>

Do not add these credentials to the frontend, Vercel VITE_* variables or Git. Do not send them in chat.

The private bucket also needs a CORS policy for browser PUT uploads. Allow only the production AirQR origin, the exact Vercel preview origin being tested, and http://localhost:5173 for local testing. Allow PUT, GET and HEAD; allow the Content-Type request header; optionally expose ETag; set MaxAgeSeconds to 3600. Keep the bucket private—presigned URLs are the temporary access mechanism.

## Neon deployment

The Neon project is sparkling-shadow-25184671, branch production. The Function source is functions/src/index.ts, and neon.ts declares the API and existing guest-request recovery schedule. Functions are built for Node.js 24.

Run npm run functions:build and npm run functions:lint to build and check the server. After authenticating with the Neon CLI, run npx neon@latest deploy and review the plan before applying config changes. The R2 cleanup schedule is intentionally not declared for automatic activation until the R2 environment variables are present and a live upload has been verified.

## Verification

Run npm run build, npm run test:unit, npm run functions:build, npm run functions:lint and npm run test:r2:presign.

The R2 presigning test uses dummy local credentials and validates signed URL shape/expiry only; it does not upload to Cloudflare. A real upload test requires the bucket-scoped R2 credentials and bucket CORS policy described above.
