# AirQR — Complete Restaurant OS

QR table ordering, kitchen tickets (KOT), live billing with GST, UPI payments, loyalty points,
guest CRM, WhatsApp win-back campaigns and reports. Built for Indian cafes and restaurants.

Only **registered restaurants/cafes** get accounts. An owner registers the business and then creates
logins for their own staff. Guests never sign up; they scan the QR code on the table.

## Run locally

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
```

Click **Try the live demo** on the home page for a pre-filled restaurant
(`demo@udupisagar.in` / `demo1234`; staff demo logins such as `kitchen@udupisagar.in` use the same password).

## What's inside

| Area | Who sees it | What it does |
|---|---|---|
| Register / Login | Public | Business registration (owner account), email + password login |
| Dashboard | Owner, Manager, Waiter | Today's sales, live tables, lapsed guests, waiter calls, recent payments |
| Tables | Owner, Manager, Waiter | Table status, running bill, add items → KOT, link guest, repeat usual, settle (UPI/Cash/Card, points, tip), verify guest UPI payments, print QR codes |
| Orders & Kitchen | All roles | KOT board (New → Preparing → Ready → Served), waiter call queue |
| Guests | Owner, Manager, Waiter | CRM with tiers (New/Regular/VIP), lapsed and birthday filters, notes, visit and points history, CSV export |
| Menu | Owner, Manager | Dishes, categories, veg flag, bestseller, stock on/off (hidden from guests instantly) |
| Loyalty | Owner, Manager | Rules, points liability, redeem/grant, transactions |
| Campaigns | Owner, Manager | Audiences (lapsed, VIP, birthday…), templates, one-tap WhatsApp send per guest, history |
| Reports | Owner, Manager | Sales by day, payment modes, top dishes, GST, tips, staff performance, guest ratings, CSV export |
| Staff | Owner | Create manager/waiter/kitchen logins, change role, reset password, disable |
| Settings | Owner | Profile, guest link, UPI ID, GST %, Google review link, loyalty rules, backup/restore, delete account |
| Guest page `/r/:slug/t/:table` | Anyone with the QR | Menu, order from seat, call waiter, live bill, tip, UPI intent, rating → Google review or private feedback. Loyalty enrollment/redemption from the public QR is disabled until phone verification is implemented. |

## Architecture

```
src/
  lib/types.ts         data model (Restaurant, User, Table, MenuItem, Guest, Kot, Payment …)
  services/ops.ts      all business rules as pure functions (billing, points, KOT, settlement)
  services/db.ts       Backend interface + LocalBackend (localStorage + BroadcastChannel)
  services/auth.ts     registration, login, staff accounts, demo
  pages/app/*          staff app (role-gated)
  pages/customer/*     guest QR page
```

### Storage modes

| Mode | When | Notes |
|---|---|---|
| **Firebase** | `VITE_FIREBASE_API_KEY` + `VITE_FIREBASE_PROJECT_ID` are set | Firebase Auth logins, Cloud Firestore data, live sync across all devices |
| **Local preview** | No Firebase env vars | Data in the browser's localStorage; guest QR links only work on the same device |

#### Firestore layout (`src/services/db.firestore.ts`)

```
restaurants/{rid}                  full profile (staff-only; includes owner metadata)
restaurants/{rid}/private/data     tables, menu, guests (CRM), KOTs, recent bills — staff only
restaurants/{rid}/public/profile   allow-listed business details — public
restaurants/{rid}/public/menu      in-stock menu — public
restaurants/{rid}/publicTables/{token}  token-bound table status + order lines — public get only (128-bit random token; no guest identity or payment metadata)
restaurants/{rid}/tables/{n}       legacy predictable table paths — staff-only and removed during owner migration
restaurants/{rid}/requests/{id}    token-bound guest requests (order, waiter call, bill, paid, feedback) — public create only
restaurants/{rid}/payments/{id}    full bill history — staff
slugs/{slug}                       guest link → restaurant
users/{uid}                        staff profile: restaurantId, role, active
```

Guests never read private data. Their requests are validated (server-side prices, stock, limits) and applied
by the staff app that's open in the restaurant (dashboard, tables or kitchen screen). **Keep at least one staff
screen open during service** so guest orders flow in. These rules are in `firestore.rules`.

The private document keeps the latest 400 bills for reports (all bills are kept in `payments/`) and fits roughly
2,000–3,000 guests. Moving guests to their own collection is the next step when a restaurant outgrows that.

#### Firebase setup

1. Create a Firebase project, add a **Web app**, enable **Authentication → Email/Password**, create a
   **Cloud Firestore** database (region e.g. `asia-south1` Mumbai).
2. Deploy the rules: `npx firebase-tools deploy --only firestore --project <project-id>`.
3. Add the `VITE_FIREBASE_*` values from `.env.example` to **Vercel → Settings → Environment Variables**
   (Production and Preview), then redeploy.
4. Firebase Console → Authentication → Settings → **Authorized domains**: add your Vercel domain(s).

Staff passwords: owners send a reset email from **Staff** (Firebase does not let a browser set someone else's password).

#### Test against emulators

```bash
npm run emulators                       # Auth + Firestore with firestore.rules
# .env.local: VITE_FIREBASE_API_KEY=demo-key, VITE_FIREBASE_PROJECT_ID=demo-airqr,
#             VITE_FIREBASE_APP_ID=1:1:web:1, VITE_USE_EMULATORS=true
npm run dev
```

## Deploy (Vercel)

`vercel.json` is included (Vite build, SPA rewrites). Import the GitHub repo in Vercel, or run `npx vercel --prod`.


## Guest request processing (Firebase mode)

Guest QR requests are durable documents under restaurants/{rid}/requests/{id}. The Firebase Functions v2 codebase in functions/ processes requests independently of staff browsers.

Lifecycle:
- pending → processing → applied in one atomic Firestore transaction.
- Transient infrastructure errors become retry with exponential backoff.
- Invalid requests and requests exhausted after eight attempts remain failed for review.
- A one-minute scheduled recovery worker reclaims due retries and expired processing leases.
- Owners and managers can view and retry a failed request from Orders & Kitchen; waiters and kitchen staff cannot. Only owners can delete request records.

Before enabling this in a Firebase project, deploy the required Firestore indexes, rules and Functions together:
firebase deploy --only firestore:rules,firestore:indexes,functions:airqr

The functions use Node.js 22 and deploy in asia-south1. Scheduled recovery requires a Firebase project on the Blaze (pay-as-you-go) plan. The local build does not deploy anything to the configured Firebase project.
