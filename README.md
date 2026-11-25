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
| Guest page `/r/:slug/t/:table` | Anyone with the QR | Menu, order from seat, call waiter, join loyalty with mobile number, repeat usual, live bill, points discount, tip, split, pay by UPI intent, rating → Google review or private feedback |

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

### Current storage: browser-local (preview mode)

Data lives in the browser's `localStorage`, and open tabs stay in sync live. This means the guest QR page
only works **on the same device/browser** as the restaurant login. Real multi-device use needs a cloud backend.

### Moving to Firebase

1. `npm i firebase`, copy `.env.example` → `.env.local` and fill in the `VITE_FIREBASE_*` values
   (also add them as Environment Variables in Vercel).
2. Implement `Backend` from `src/services/db.ts` with Firestore:
   `restaurants/{id}`, `restaurants/{id}/private/data` (or split into sub-collections), `users/{uid}`.
   `mutate()` becomes `runTransaction`, `subscribe()` becomes `onSnapshot`.
3. Replace hashing in `src/services/auth.ts` with Firebase Auth (`createUserWithEmailAndPassword`,
   `signInWithEmailAndPassword`); keep the same exported functions so pages don't change.
   Staff creation should go through a Cloud Function (Admin SDK) so the owner stays signed in.
4. Security rules: staff can read/write only their `restaurantId`; guests can read the public menu
   and write orders/waiter calls for a table, nothing else.
5. Drive / file storage (menu photos, backups) can then use Firebase Storage or the Google Drive API.

## Deploy (Vercel)

`vercel.json` is included (Vite build, SPA rewrites). Import the GitHub repo in Vercel, or run `npx vercel --prod`.
