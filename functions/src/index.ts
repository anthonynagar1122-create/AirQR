import { Hono } from "hono";
import { cors } from "hono/cors";
import { Pool, type PoolClient } from "pg";
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { attachDatabasePool } from "@neon/functions";
import { createRealtime, rawSql } from "@neon/realtime/server";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { parseTriggerDelivery } from "@neon/functions/triggers";
import type { Restaurant, RestaurantData, Role } from "../../src/lib/types";
import { applyGuestRequest, publicMenu, publicRestaurant, publicTable, type GuestRequest } from "../../src/services/guestOps";
import { emptyData } from "../../src/services/ops";
import {
  buildR2ObjectKey,
  extensionForR2ContentType,
  safeR2Filename,
  validateR2Upload,
} from "./r2-policy";

const env = (key: string): string => {
  const value = process.env[key];
  if (!value) throw new Error(key + " is required");
  return value;
};
const pool = new Pool({ connectionString: env("DATABASE_URL"), max: 5 });
attachDatabasePool(pool);
pool.on("error", (error) => console.error("AirQR Postgres pool error", error));
const realtime = process.env.NEON_REALTIME_SECRET
  ? createRealtime({ secret: process.env.NEON_REALTIME_SECRET, db: "neondb" })
  : null;
const issuer = env("NEON_AUTH_BASE_URL");
const jwks = createRemoteJWKSet(new URL(env("NEON_AUTH_JWKS_URL")));
const r2AccountId = process.env.R2_ACCOUNT_ID;
const r2BucketName = process.env.R2_BUCKET_NAME || "airqr";
const r2Endpoint = r2AccountId ? "https://" + r2AccountId + ".r2.cloudflarestorage.com" : undefined;
const r2Client = r2Endpoint && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY
  ? new S3Client({
      region: "auto",
      endpoint: r2Endpoint,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID,
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY,
      },
    })
  : null;

function r2Ready() {
  if (!r2Client) {
    throw Object.assign(
      new Error("Cloudflare R2 is not configured. Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY on the Neon Function."),
      { status: 503 },
    );
  }
}

async function presignR2Upload(key: string, contentType: string, expires = 300) {
  r2Ready();
  return getSignedUrl(
    r2Client!,
    new PutObjectCommand({
      Bucket: r2BucketName,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: expires },
  );
}

async function presignR2Download(key: string, expires = 900) {
  r2Ready();
  return getSignedUrl(
    r2Client!,
    new GetObjectCommand({ Bucket: r2BucketName, Key: key }),
    { expiresIn: expires },
  );
}

const allowedOrigins = new Set([
  "https://airqr-three.vercel.app",
  "https://airqr-9pwwvqod6-anthonynagar1122-7962s-projects.vercel.app",
  "http://localhost:5173",
]);
const maxStateBytes = 900000;
const maxUploadBytes = 10 * 1024 * 1024;
const maxAttempts = 8;

type Identity = { userId: string; email: string; name: string };
type Membership = { restaurant_id: string; name: string; email: string; phone: string; role: Role; active: boolean };
type RestaurantRow = { id: string; slug: string; profile: Restaurant; owner_auth_user_id: string };
type StateRow = { data: RestaurantData; version: string };
type RequestRow = {
  id: string; restaurant_id: string; request_type: GuestRequest["type"]; table_number: number;
  qr_token: string; payload: Record<string, unknown>; status: string; attempt_count: number;
  lock_until?: Date | string | null; next_attempt_at?: Date | string | null;
};

const app = new Hono();
app.use("*", cors({
  origin: (origin) => origin && allowedOrigins.has(origin) ? origin : "",
  allowHeaders: ["Authorization", "Content-Type", "If-Match"],
  allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  exposeHeaders: ["ETag"],
  maxAge: 600,
}));
app.onError((error, c) => {
  const status = Number((error as { status?: number }).status) || 500;
  console.error("AirQR API error", { path: c.req.path, status, message: error.message });
  return c.json({ error: status === 500 ? "internal_error" : "request_error",
    message: status === 500 ? "The request could not be completed" : error.message }, status as 400);
});

async function identity(request: Request): Promise<Identity> {
  const auth = request.headers.get("authorization");
  if (!auth || !auth.toLowerCase().startsWith("bearer ")) {
    throw Object.assign(new Error("Sign in required"), { status: 401 });
  }
  try {
    const verified = await jwtVerify(auth.slice(7), jwks, { issuer });
    if (!verified.payload.sub) throw new Error("Missing user subject");
    return {
      userId: String(verified.payload.sub),
      email: String(verified.payload.email || ""),
      name: String(verified.payload.name || ""),
    };
  } catch {
    throw Object.assign(new Error("Your session expired. Please sign in again."), { status: 401 });
  }
}
async function member(userId: string, restaurantId: string): Promise<Membership> {
  const result = await pool.query<Membership>(
    "SELECT restaurant_id,name,email,phone,role,active FROM public.airqr_staff_profiles WHERE auth_user_id=$1 AND restaurant_id=$2 AND active=true",
    [userId, restaurantId],
  );
  if (!result.rowCount) throw Object.assign(new Error("You do not have active access to this restaurant"), { status: 403 });
  return result.rows[0];
}
function roles(m: Membership, allowed: Role[]) {
  if (!allowed.includes(m.role)) throw Object.assign(new Error("You do not have permission to perform this action"), { status: 403 });
}
function safeProfile(profile: Restaurant): Restaurant {
  const { ownerId: _ownerId, ...safe } = profile;
  return safe as Restaurant;
}
function ensureTokens(data: RestaurantData) {
  for (const table of data.tables) {
    if (!/^[a-f0-9]{32}$/i.test(table.qrToken || "")) table.qrToken = randomBytes(16).toString("hex");
  }
}
function ensureSize(data: RestaurantData) {
  if (Buffer.byteLength(JSON.stringify(data)) > maxStateBytes) {
    throw Object.assign(new Error("Restaurant data is too large. Export inactive guest history and retry."), { status: 413 });
  }
}
async function writeProjections(client: PoolClient, rid: string, profile: Restaurant, data: RestaurantData) {
  const safe = publicRestaurant(profile);
  const menu = publicMenu(data);
  const publicMenuProjection = {
    ...menu,
    // This projection is only served by the trusted API. Its imageKey is
    // stripped before any public QR response is returned.
    menu: menu.menu.map(({ imageUrl: _imageUrl, ...item }) => item),
  };
  await client.query(
    "INSERT INTO public.airqr_public_profiles(restaurant_id,projection,updated_at) VALUES($1,$2::jsonb,now()) ON CONFLICT(restaurant_id) DO UPDATE SET projection=EXCLUDED.projection,updated_at=now()",
    [rid, JSON.stringify(safe)],
  );
  await client.query(
    "INSERT INTO public.airqr_public_menus(restaurant_id,projection,updated_at) VALUES($1,$2::jsonb,now()) ON CONFLICT(restaurant_id) DO UPDATE SET projection=EXCLUDED.projection,updated_at=now()",
    [rid, JSON.stringify(publicMenuProjection)],
  );
  const tokens = data.tables.map((table) => table.qrToken);
  await client.query("DELETE FROM public.airqr_public_tables WHERE restaurant_id=$1 AND NOT(qr_token=ANY($2::text[]))", [rid, tokens]);
  for (const table of data.tables) {
    await client.query(
      "INSERT INTO public.airqr_public_tables(restaurant_id,table_number,qr_token,projection,updated_at) VALUES($1,$2,$3,$4::jsonb,now()) ON CONFLICT(restaurant_id,table_number) DO UPDATE SET qr_token=EXCLUDED.qr_token,projection=EXCLUDED.projection,updated_at=now()",
      [rid, table.number, table.qrToken, JSON.stringify(publicTable(data, table.number))],
    );
  }
}
async function audit(client: PoolClient, rid: string, actor: string | null, action: string, entity: string, entityId: string, metadata: Record<string, unknown> = {}) {
  await client.query(
    "INSERT INTO public.airqr_audit_log(restaurant_id,actor_auth_user_id,action,entity_type,entity_id,metadata) VALUES($1,$2,$3,$4,$5,$6::jsonb)",
    [rid, actor, action, entity, entityId, JSON.stringify(metadata)],
  );
}
async function getState(rid: string) {
  const result = await pool.query<RestaurantRow & StateRow>(
    "SELECT r.id,r.slug,r.profile,r.owner_auth_user_id,s.data,s.version FROM public.airqr_restaurants r JOIN public.airqr_restaurant_state s ON s.restaurant_id=r.id WHERE r.id=$1",
    [rid],
  );
  if (!result.rowCount) throw Object.assign(new Error("Restaurant not found"), { status: 404 });
  return result.rows[0];
}

async function processRequest(requestId: string) {
  const client = await pool.connect();
  let picked: RequestRow | undefined;
  let attempts = 0;
  const workerToken = randomUUID();
  try {
    await client.query("BEGIN");
    const result = await client.query<RequestRow>("SELECT * FROM public.airqr_guest_requests WHERE id=$1 FOR UPDATE", [requestId]);
    if (!result.rowCount) { await client.query("ROLLBACK"); return { status: "missing" }; }
    picked = result.rows[0];
    if (picked.status === "applied" || picked.status === "failed") {
      await client.query("ROLLBACK"); return { status: picked.status };
    }
    if (picked.status === "processing" && picked.lock_until && new Date(picked.lock_until as unknown as string).getTime() > Date.now()) {
      await client.query("ROLLBACK"); return { status: "processing" };
    }
    if (picked.status === "retry" && picked.next_attempt_at && new Date(picked.next_attempt_at as unknown as string).getTime() > Date.now()) {
      await client.query("ROLLBACK"); return { status: "retry" };
    }
    const claim = await client.query(
      "UPDATE public.airqr_guest_requests SET status='processing',attempt_count=attempt_count+1,worker_token=$2,lock_until=now()+interval '2 minutes',processing_started_at=now(),updated_at=now(),next_attempt_at=NULL,last_error_message=NULL,failure_code=NULL WHERE id=$1 RETURNING attempt_count",
      [requestId, workerToken],
    );
    attempts = Number(claim.rows[0].attempt_count);
    const restaurant = await client.query<RestaurantRow>("SELECT id,slug,profile,owner_auth_user_id FROM public.airqr_restaurants WHERE id=$1", [picked.restaurant_id]);
    const state = await client.query<StateRow>("SELECT data,version FROM public.airqr_restaurant_state WHERE restaurant_id=$1 FOR UPDATE", [picked.restaurant_id]);
    if (!restaurant.rowCount || !state.rowCount) throw Object.assign(new Error("Restaurant data is unavailable"), { permanent: true });
    const data = state.rows[0].data;
    const table = data.tables.find((t) => t.number === picked!.table_number && t.qrToken === picked!.qr_token);
    if (!table) throw Object.assign(new Error("This table QR is invalid or has been replaced"), { permanent: true });
    try {
      applyGuestRequest(data, restaurant.rows[0].profile, picked.table_number,
        { ...picked.payload, type: picked.request_type } as GuestRequest);
    } catch (error) {
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { permanent: true });
    }
    ensureTokens(data);
    ensureSize(data);
    await client.query("UPDATE public.airqr_restaurant_state SET data=$2::jsonb,version=version+1,updated_at=now() WHERE restaurant_id=$1",
      [picked.restaurant_id, JSON.stringify(data)]);
    await writeProjections(client, picked.restaurant_id, restaurant.rows[0].profile, data);
    await client.query(
      "UPDATE public.airqr_guest_requests SET status='applied',processed_at=now(),result=$2::jsonb,worker_token=NULL,lock_until=NULL,next_attempt_at=NULL,last_error_message=NULL,failure_code=NULL,updated_at=now() WHERE id=$1 AND worker_token=$3",
      [requestId, JSON.stringify({ tableNumber: picked.table_number, requestType: picked.request_type }), workerToken],
    );
    await audit(client, picked.restaurant_id, null, "guest_request_applied", "guest_request", requestId,
      { type: picked.request_type, tableNumber: picked.table_number });
    await client.query("COMMIT");
    return { status: "applied", attempts };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    const message = (error instanceof Error ? error.message : String(error)).slice(0, 400);
    const permanent = Boolean((error as { permanent?: boolean })?.permanent);
    const status = permanent || attempts >= maxAttempts ? "failed" : "retry";
    if (picked) await pool.query(
      "UPDATE public.airqr_guest_requests SET status=$2,failure_code=$3,last_error_message=$4,failed_at=CASE WHEN $2='failed' THEN now() ELSE NULL END,next_attempt_at=CASE WHEN $2='retry' THEN now()+make_interval(secs=>LEAST(900,15*power(2,GREATEST(0,$5-1))::int)) ELSE NULL END,worker_token=NULL,lock_until=NULL,updated_at=now() WHERE id=$1 AND status IN ('pending','processing','retry')",
      [requestId, status, permanent ? "request_rejected" : "processing_error", message, attempts],
    );
    return { status, error: message, attempts };
  } finally {
    client.release();
  }
}
async function processDue() {
  const due = await pool.query<{ id: string }>(
    "SELECT id FROM public.airqr_guest_requests WHERE status='pending' OR(status='retry' AND next_attempt_at<=now()) OR(status='processing' AND lock_until<=now()) ORDER BY created_at LIMIT 100",
  );
  const results = await Promise.all(due.rows.map((row) => processRequest(row.id)));
  return { checked: due.rowCount, results };
}

app.get("/health", async (c) => {
  const result = await pool.query("SELECT 1 AS ok");
  return c.json({ ok: result.rows[0].ok === 1, service: "airqr-neon-api" });
});
app.get("/api/me", async (c) => {
  const who = await identity(c.req.raw);
  const result = await pool.query<Membership>("SELECT restaurant_id,name,email,phone,role,active FROM public.airqr_staff_profiles WHERE auth_user_id=$1 AND active=true", [who.userId]);
  return c.json({ user: result.rows[0] || null, hasRestaurant: Boolean(result.rowCount) });
});

app.get("/api/restaurants/slug/:slug/exists", async (c) => {
  const result = await pool.query("SELECT 1 FROM public.airqr_restaurants WHERE slug=$1", [c.req.param("slug")]);
  return c.json({ exists: Boolean(result.rowCount) });
});

app.post("/api/restaurants", async (c) => {
  const who = await identity(c.req.raw);
  const body = await c.req.json<{ profile: Restaurant; data?: RestaurantData; ownerName?: string; phone?: string }>();
  if (!body.profile?.name?.trim() || !body.profile.city?.trim()) return c.json({ error: "Business name and city are required" }, 400);
  const profile = { ...body.profile, id: body.profile.id || "r_" + randomUUID().replace(/-/g, "").slice(0, 18) };
  profile.slug = String(profile.slug || profile.name).toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40) || "restaurant";
  const data = body.data || emptyData(6);
  ensureTokens(data); ensureSize(data);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const exists = await client.query("SELECT 1 FROM public.airqr_restaurants WHERE slug=$1", [profile.slug]);
    if (exists.rowCount) profile.slug += "-" + randomBytes(3).toString("hex");
    await client.query("INSERT INTO public.airqr_restaurants(id,slug,profile,owner_auth_user_id) VALUES($1,$2,$3::jsonb,$4)",
      [profile.id, profile.slug, JSON.stringify(safeProfile(profile)), who.userId]);
    await client.query("INSERT INTO public.airqr_restaurant_state(restaurant_id,data) VALUES($1,$2::jsonb)", [profile.id, JSON.stringify(data)]);
    await client.query("INSERT INTO public.airqr_staff_profiles(auth_user_id,restaurant_id,name,email,phone,role,active) VALUES($1,$2,$3,$4,$5,'owner',true)",
      [who.userId, profile.id, body.ownerName || who.name || "Owner", who.email, body.phone || ""]);
    await writeProjections(client, profile.id, profile, data);
    await audit(client, profile.id, who.userId, "restaurant_registered", "restaurant", profile.id, { slug: profile.slug });
    await client.query("COMMIT");
    return c.json({ restaurant: safeProfile(profile), user: { id: who.userId, restaurantId: profile.id, name: body.ownerName || who.name || "Owner", email: who.email, phone: body.phone || "", role: "owner", active: true } }, 201);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {}); throw error;
  } finally { client.release(); }
});
app.get("/api/restaurants/:id", async (c) => {
  const who = await identity(c.req.raw); const id = c.req.param("id"); const m = await member(who.userId, id);
  const state = await getState(id);
  const visibleData = structuredClone(state.data);
  if (m.role === "kitchen") {
    visibleData.guests = [];
    visibleData.payments = [];
    visibleData.pointsTx = [];
    visibleData.waiterCalls = [];
    visibleData.campaigns = [];
    visibleData.feedback = [];
  } else if (m.role === "waiter") {
    visibleData.payments = [];
    visibleData.pointsTx = [];
    visibleData.campaigns = [];
  }
  return c.json({ restaurant: safeProfile(state.profile), data: visibleData, version: state.version,
    user: { id: who.userId, restaurantId: id, name: m.name, email: m.email, phone: m.phone, role: m.role, active: m.active } },
    200, { ETag: String(state.version) });
});

app.put("/api/restaurants/:id/profile", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const m = await member(who.userId, id);
  roles(m, ["owner"]);
  const body = await c.req.json<{ profile: Restaurant }>();
  if (!body.profile?.name?.trim() || !body.profile.city?.trim()) return c.json({ error: "Restaurant name and city are required" }, 400);
  const slug = String(body.profile.slug || "").toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/(^-|-$)/g, "").slice(0, 50);
  if (!slug) return c.json({ error: "A valid restaurant link name is required" }, 400);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query("SELECT id FROM public.airqr_restaurants WHERE id=$1 FOR UPDATE", [id]);
    if (!current.rowCount) { await client.query("ROLLBACK"); return c.notFound(); }
    const duplicate = await client.query("SELECT 1 FROM public.airqr_restaurants WHERE slug=$1 AND id<>$2", [slug,id]);
    if (duplicate.rowCount) { await client.query("ROLLBACK"); return c.json({ error: "That restaurant link name is already taken" }, 409); }
    const profile = safeProfile({ ...body.profile, id, slug, ownerId: undefined });
    await client.query("UPDATE public.airqr_restaurants SET slug=$2,profile=$3::jsonb,updated_at=now() WHERE id=$1", [id,slug,JSON.stringify(profile)]);
    const state = await client.query<StateRow>("SELECT data FROM public.airqr_restaurant_state WHERE restaurant_id=$1", [id]);
    if (state.rowCount) {
      await writeProjections(client,id,profile,state.rows[0].data);
      await client.query("UPDATE public.airqr_restaurant_state SET version=version+1,updated_at=now() WHERE restaurant_id=$1",[id]);
    }
    await audit(client,id,who.userId,"restaurant_profile_updated","restaurant",id,{slug});
    await client.query("COMMIT");
    return c.json({ restaurant: profile });
  } catch (error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { client.release(); }
});

app.delete("/api/restaurants/:id", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const m = await member(who.userId,id);
  roles(m,["owner"]);
  const result = await pool.query("DELETE FROM public.airqr_restaurants WHERE id=$1 AND owner_auth_user_id=$2 RETURNING id",[id,who.userId]);
  if (!result.rowCount) return c.notFound();
  return c.json({ deleted: true });
});


app.get("/api/staff/:userId", async (c) => {
  const who = await identity(c.req.raw);
  const staffId = c.req.param("userId");
  const result = await pool.query(
    "SELECT auth_user_id AS id,restaurant_id,name,email,phone,role,active,extract(epoch from created_at)*1000 AS created_at FROM public.airqr_staff_profiles WHERE auth_user_id=$1",
    [staffId],
  );
  if (!result.rowCount) return c.notFound();
  const row = result.rows[0];
  const current = await member(who.userId, row.restaurant_id);
  roles(current, ["owner"]);
  return c.json({ user:{id:row.id,restaurantId:row.restaurant_id,name:row.name,email:row.email,phone:row.phone,role:row.role,active:row.active,createdAt:row.created_at,passwordHash:""} });
});

app.get("/api/staff-invites/:token", async (c) => {
  const token = c.req.param("token");
  if (token.length < 40 || token.length > 100) return c.json({error:"Invalid invitation"},400);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const result = await pool.query(
    "SELECT i.email,i.name,i.role,i.expires_at,r.name AS restaurant_name FROM public.airqr_staff_invites i JOIN public.airqr_restaurants r ON r.id=i.restaurant_id WHERE i.invite_token_hash=$1 AND i.accepted_at IS NULL AND i.expires_at>now()",
    [tokenHash],
  );
  if (!result.rowCount) return c.json({error:"This invitation is invalid or expired"},410);
  return c.json(result.rows[0]);
});

app.get("/api/restaurants/:id/staff", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const m = await member(who.userId,id);
  roles(m,["owner"]);
  const result = await pool.query("SELECT auth_user_id AS id,restaurant_id,name,email,phone,role,active,extract(epoch from created_at)*1000 AS created_at FROM public.airqr_staff_profiles WHERE restaurant_id=$1 ORDER BY created_at ASC",[id]);
  const users = result.rows.map((u) => ({ id:u.id, restaurantId:u.restaurant_id, name:u.name, email:u.email, phone:u.phone, role:u.role, active:u.active, createdAt:u.created_at, passwordHash:"" }));
  return c.json({ users });
});

app.put("/api/restaurants/:id/staff/:userId", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const staffId = c.req.param("userId");
  const m = await member(who.userId,id);
  roles(m,["owner"]);
  if (staffId === who.userId) return c.json({ error: "The owner account cannot be changed here" },403);
  const body = await c.req.json<{role?:Role;active?:boolean}>();
  if (body.role !== undefined && !["manager","waiter","kitchen"].includes(body.role)) return c.json({ error: "Invalid staff role" },400);
  const result = await pool.query("UPDATE public.airqr_staff_profiles SET role=COALESCE($3,role),active=COALESCE($4,active),updated_at=now() WHERE auth_user_id=$1 AND restaurant_id=$2 AND role<>'owner' RETURNING auth_user_id AS id,restaurant_id,name,email,phone,role,active,extract(epoch from created_at)*1000 AS created_at",[staffId,id,body.role ?? null,body.active ?? null]);
  if (!result.rowCount) return c.notFound();
  await pool.query("UPDATE public.airqr_restaurant_state SET version=version+1,updated_at=now() WHERE restaurant_id=$1",[id]);
  const auditClient = await pool.connect();
  try { await audit(auditClient,id,who.userId,"staff_updated","staff",staffId,{role:body.role,active:body.active}); }
  finally { auditClient.release(); }
  const u=result.rows[0];
  return c.json({ user:{id:u.id,restaurantId:u.restaurant_id,name:u.name,email:u.email,phone:u.phone,role:u.role,active:u.active,createdAt:u.created_at,passwordHash:""} });
});

app.delete("/api/restaurants/:id/staff/:userId", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const staffId = c.req.param("userId");
  const m = await member(who.userId,id);
  roles(m,["owner"]);
  if (staffId === who.userId) return c.json({ error: "The owner cannot remove their own access" },403);
  const result = await pool.query("DELETE FROM public.airqr_staff_profiles WHERE auth_user_id=$1 AND restaurant_id=$2 AND role<>'owner' RETURNING auth_user_id",[staffId,id]);
  if (!result.rowCount) return c.notFound();
  await pool.query("UPDATE public.airqr_restaurant_state SET version=version+1,updated_at=now() WHERE restaurant_id=$1",[id]);
  const auditClient = await pool.connect();
  try { await audit(auditClient,id,who.userId,"staff_removed","staff",staffId); }
  finally { auditClient.release(); }
  return c.json({ deleted: true });
});

app.post("/api/restaurants/:id/staff-invites", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  const m = await member(who.userId,id);
  roles(m,["owner"]);
  const body = await c.req.json<{name:string;email:string;phone?:string;role:Role}>();
  const email = String(body.email || "").trim().toLowerCase();
  const name = String(body.name || "").trim();
  if (!name || !/^\S+@\S+\.\S+$/.test(email)) return c.json({error:"Enter a name and valid email"},400);
  if (!["manager","waiter","kitchen"].includes(body.role)) return c.json({error:"Invalid staff role"},400);
  const existing = await pool.query("SELECT 1 FROM public.airqr_staff_profiles WHERE restaurant_id=$1 AND lower(email)=lower($2)",[id,email]);
  if (existing.rowCount) return c.json({error:"This email already has access to the restaurant"},409);
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await pool.query("INSERT INTO public.airqr_staff_invites(restaurant_id,email,name,phone,role,invite_token_hash,expires_at,created_by) VALUES($1,$2,$3,$4,$5,$6,now()+interval '7 days',$7)",[id,email,name,String(body.phone||""),body.role,tokenHash,who.userId]);
  const auditClient = await pool.connect();
  try { await audit(auditClient,id,who.userId,"staff_invited","staff_invite",email,{role:body.role}); }
  finally { auditClient.release(); }
  const origin = c.req.header("origin") || "https://airqr-three.vercel.app";
  return c.json({email,name,role:body.role,inviteUrl:origin+"/invite/"+token,expiresInDays:7},201);
});

app.post("/api/staff-invites/:token/accept", async (c) => {
  const who = await identity(c.req.raw);
  const token = c.req.param("token");
  if (token.length < 40 || token.length > 100) return c.json({error:"Invalid invitation"},400);
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const invite = await client.query("SELECT * FROM public.airqr_staff_invites WHERE invite_token_hash=$1 AND accepted_at IS NULL AND expires_at>now() FOR UPDATE",[tokenHash]);
    if (!invite.rowCount) { await client.query("ROLLBACK"); return c.json({error:"This invitation is invalid or expired"},410); }
    const item = invite.rows[0];
    if (String(item.email).toLowerCase() !== who.email.toLowerCase()) {
      await client.query("ROLLBACK");
      return c.json({error:"Sign in using the email address this invitation was sent to"},403);
    }
    await client.query("INSERT INTO public.airqr_staff_profiles(auth_user_id,restaurant_id,name,email,phone,role,active) VALUES($1,$2,$3,$4,$5,$6,true) ON CONFLICT(auth_user_id) DO UPDATE SET restaurant_id=EXCLUDED.restaurant_id,name=EXCLUDED.name,email=EXCLUDED.email,phone=EXCLUDED.phone,role=EXCLUDED.role,active=true,updated_at=now()",[who.userId,item.restaurant_id,item.name,item.email,item.phone,item.role]);
    await client.query("UPDATE public.airqr_staff_invites SET accepted_auth_user_id=$2,accepted_at=now() WHERE id=$1",[item.id,who.userId]);
    await client.query("UPDATE public.airqr_restaurant_state SET version=version+1,updated_at=now() WHERE restaurant_id=$1",[item.restaurant_id]);
    await audit(client,item.restaurant_id,who.userId,"staff_invite_accepted","staff",who.userId,{role:item.role});
    await client.query("COMMIT");
    return c.json({user:{id:who.userId,restaurantId:item.restaurant_id,name:item.name,email:item.email,phone:item.phone,role:item.role,active:true}});
  } catch(error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { client.release(); }
});

app.put("/api/restaurants/:id/state", async (c) => {
  const who = await identity(c.req.raw); const id = c.req.param("id"); const m = await member(who.userId,id);
  const expected = Number(c.req.header("if-match"));
  if (!Number.isSafeInteger(expected) || expected < 1) return c.json({ error: "A valid If-Match state version is required" },428);
  const body = await c.req.json<{ data: RestaurantData }>();
  if (!body.data || !Array.isArray(body.data.tables) || !Array.isArray(body.data.menu)) return c.json({ error: "Invalid restaurant state" },400);
  if (m.role === "kitchen") {
    const old = await pool.query<StateRow>("SELECT data,version FROM public.airqr_restaurant_state WHERE restaurant_id=$1",[id]);
    if (!old.rowCount) return c.notFound();
    const { kots: _newKots, ...nextWithoutKots } = body.data;
    const { kots: _oldKots, ...oldWithoutKots } = old.rows[0].data;
    if (JSON.stringify(nextWithoutKots) !== JSON.stringify(oldWithoutKots)) {
      return c.json({ error: "Kitchen users can update KOT status only" },403);
    }
  }
  if (m.role === "waiter") {
    const old = await pool.query<StateRow>("SELECT data,version FROM public.airqr_restaurant_state WHERE restaurant_id=$1",[id]);
    if (!old.rowCount) return c.notFound();
    const d = old.rows[0].data;
    for (const key of ["menu","guests","categories","campaigns","pointsTx"] as const) {
      if (JSON.stringify(body.data[key]) !== JSON.stringify(d[key])) return c.json({ error: "Waiters cannot edit menu, CRM, campaigns or loyalty settings" },403);
    }
  }
  ensureTokens(body.data); ensureSize(body.data);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const current = await client.query<StateRow>("SELECT data,version FROM public.airqr_restaurant_state WHERE restaurant_id=$1 FOR UPDATE",[id]);
    if (!current.rowCount) { await client.query("ROLLBACK"); return c.notFound(); }
    if (Number(current.rows[0].version) !== expected) {
      await client.query("ROLLBACK");
      return c.json({ error: "state_conflict", currentVersion: current.rows[0].version },409);
    }
    const restaurant = await client.query<RestaurantRow>("SELECT id,slug,profile,owner_auth_user_id FROM public.airqr_restaurants WHERE id=$1",[id]);
    await client.query("UPDATE public.airqr_restaurant_state SET data=$2::jsonb,version=version+1,updated_at=now() WHERE restaurant_id=$1",[id,JSON.stringify(body.data)]);
    await writeProjections(client,id,restaurant.rows[0].profile,body.data);
    await audit(client,id,who.userId,"restaurant_state_updated","restaurant_state",id,{ role:m.role });
    await client.query("COMMIT");
    return c.json({ version:expected+1 },200,{ ETag:String(expected+1) });
  } catch(error) { await client.query("ROLLBACK").catch(()=>{}); throw error; }
  finally { client.release(); }
});
app.post("/api/restaurants/:id/live", async (c) => {
  const who = await identity(c.req.raw);
  const id = c.req.param("id");
  await member(who.userId, id);
  if (!realtime) return c.json({ error: "Neon Realtime is not configured on this branch" }, 503);
  const query = rawSql<{ restaurant_id: string; version: string; updated_at: Date }>(
    "SELECT restaurant_id,version,updated_at FROM public.airqr_restaurant_state WHERE restaurant_id=$1",
    [id],
  );
  return c.json(await realtime.seal({ query }));
});
app.get("/api/public/:slug/:table/:token", async (c) => {
  const slug = c.req.param("slug");
  const tableNumber = Number(c.req.param("table"));
  const token = c.req.param("token");
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || !/^[a-f0-9]{32}$/i.test(token)) return c.notFound();
  const result = await pool.query<{
    restaurant: Restaurant;
    menu: { menu: RestaurantData["menu"]; categories: string[] };
    table_projection: ReturnType<typeof publicTable>;
    restaurant_id: string;
  }>(
    "SELECT r.id AS restaurant_id,p.projection AS restaurant,m.projection AS menu,t.projection AS table_projection " +
    "FROM public.airqr_restaurants r " +
    "JOIN public.airqr_public_profiles p ON p.restaurant_id=r.id " +
    "JOIN public.airqr_public_menus m ON m.restaurant_id=r.id " +
    "JOIN public.airqr_public_tables t ON t.restaurant_id=r.id " +
    "WHERE r.slug=$1 AND t.table_number=$2 AND t.qr_token=$3",
    [slug, tableNumber, token],
  );
  if (!result.rowCount) return c.notFound();

  const row = result.rows[0];
  const menuItems = row.menu.menu || [];
  const imageKeys = menuItems
    .map((item) => item.imageKey)
    .filter((key): key is string => typeof key === "string" && key.startsWith("restaurants/" + row.restaurant_id + "/menu_image/"));
  const files = imageKeys.length
    ? await pool.query<{ entity_id: string; object_key: string }>(
        "SELECT entity_id,object_key FROM public.airqr_files " +
        "WHERE restaurant_id=$1 AND purpose='menu_image' AND status='uploaded' AND object_key=ANY($2::text[])",
        [row.restaurant_id, imageKeys],
      )
    : { rows: [] as { entity_id: string; object_key: string }[] };
  const imageByItem = new Map(files.rows.map((file) => [file.entity_id, file.object_key]));
  const signedMenu = await Promise.all(menuItems.map(async (item) => {
    const { imageKey, imageUrl: _oldImageUrl, ...safeItem } = item;
    if (!imageKey || imageByItem.get(item.id) !== imageKey) return safeItem;
    try {
      return { ...safeItem, imageUrl: await presignR2Download(imageKey, 900) };
    } catch {
      console.error("AirQR public menu image signing failed", { restaurantId: row.restaurant_id, itemId: item.id });
      return safeItem;
    }
  }));
  return c.json({
    restaurant: row.restaurant,
    menu: { ...row.menu, menu: signedMenu },
    table_projection: row.table_projection,
  });
});
app.post("/api/public/:slug/:table/:token/live", async (c) => {
  const slug = c.req.param("slug");
  const tableNumber = Number(c.req.param("table"));
  const qrToken = c.req.param("token");
  if (!Number.isInteger(tableNumber) || tableNumber < 1 || !/^[a-f0-9]{32}$/i.test(qrToken)) return c.notFound();
  if (!realtime) return c.json({ error: "Neon Realtime is not configured on this branch" }, 503);
  const query = rawSql<{
    restaurant: Restaurant;
    menu: { menu: RestaurantData["menu"]; categories: string[] };
    table_projection: ReturnType<typeof publicTable>;
  }>(
    "SELECT p.projection AS restaurant," +
    "jsonb_build_object('menu',(" +
    "SELECT COALESCE(jsonb_agg(item - 'imageKey' - 'imageUrl'),'[]'::jsonb) " +
    "FROM jsonb_array_elements(m.projection->'menu') AS menu_items(item))," +
    "'categories',m.projection->'categories') AS menu," +
    "t.projection AS table_projection " +
    "FROM public.airqr_restaurants r " +
    "JOIN public.airqr_public_profiles p ON p.restaurant_id=r.id " +
    "JOIN public.airqr_public_menus m ON m.restaurant_id=r.id " +
    "JOIN public.airqr_public_tables t ON t.restaurant_id=r.id " +
    "WHERE r.slug=$1 AND t.table_number=$2 AND t.qr_token=$3",
    [slug, tableNumber, qrToken],
  );
  return c.json(await realtime.seal({ query }));
});
app.post("/api/public/:slug/:table/:token/requests", async (c) => {
  const a=c.req.param("slug"), b=Number(c.req.param("table")), token=c.req.param("token");
  const body=await c.req.json<GuestRequest>();
  if(!body || !["order","call","bill","paid","feedback"].includes(body.type)) return c.json({error:"Invalid request type"},400);
  const restaurant=await pool.query<{id:string}>("SELECT r.id FROM public.airqr_restaurants r JOIN public.airqr_public_tables t ON t.restaurant_id=r.id WHERE r.slug=$1 AND t.table_number=$2 AND t.qr_token=$3",[a,b,token]);
  if(!restaurant.rowCount) return c.notFound();
  const payload={...body} as Record<string,unknown>; delete payload.type;
  const insert=await pool.query<{id:string}>("INSERT INTO public.airqr_guest_requests(restaurant_id,request_type,table_number,qr_token,payload) VALUES($1,$2,$3,$4,$5::jsonb) RETURNING id",[restaurant.rows[0].id,body.type,b,token,JSON.stringify(payload)]);
  const result=await processRequest(insert.rows[0].id);
  return c.json({id:insert.rows[0].id,...result},202);
});
app.get("/api/restaurants/:id/failed-requests",async(c)=>{
  const who=await identity(c.req.raw),id=c.req.param("id"),m=await member(who.userId,id); roles(m,["owner","manager"]);
  const result=await pool.query("SELECT id,request_type AS type,table_number AS \"tableNumber\",attempt_count AS \"attemptCount\",failure_code AS \"failureCode\",last_error_message AS \"lastErrorMessage\",failed_at AS \"failedAt\" FROM public.airqr_guest_requests WHERE restaurant_id=$1 AND status='failed' ORDER BY failed_at DESC LIMIT 25",[id]);
  return c.json({requests:result.rows});
});
app.post("/api/restaurants/:id/failed-requests/:requestId/retry",async(c)=>{
  const who=await identity(c.req.raw),id=c.req.param("id"),m=await member(who.userId,id); roles(m,["owner","manager"]);
  const rid=c.req.param("requestId");
  const changed=await pool.query("UPDATE public.airqr_guest_requests SET status='pending',attempt_count=0,next_attempt_at=NULL,failure_code=NULL,last_error_message=NULL,failed_at=NULL,worker_token=NULL,lock_until=NULL,updated_at=now() WHERE id=$1 AND restaurant_id=$2 AND status='failed' RETURNING id",[rid,id]);
  if(!changed.rowCount) return c.json({error:"Only failed requests can be retried"},409);
  return c.json(await processRequest(rid),202);
});
app.post("/api/jobs/process-requests",async(c)=>{
  const parsed=await parseTriggerDelivery(c.req.raw);
  if(!parsed.ok || parsed.invocation.type!=="schedule") return c.text("Unauthorized",401);
  return c.json(await processDue());
});
app.post("/api/storage/uploads/init", async (c) => {
  const who = await identity(c.req.raw);
  const body = await c.req.json<{
    restaurantId: string;
    originalFilename: string;
    contentType: string;
    byteSize: number;
    purpose: "menu_image" | "restaurant_logo" | "restaurant_document";
    entityId?: string;
  }>();
  const restaurantId = String(body.restaurantId || "");
  const m = await member(who.userId, restaurantId);
  roles(m, ["owner", "manager"]);

  const originalFilename = safeR2Filename(body.originalFilename);
  const contentType = String(body.contentType || "").toLowerCase();
  const byteSize = Number(body.byteSize);
  const purpose = body.purpose;
  const extension = extensionForR2ContentType(contentType);
  const validationError = validateR2Upload({ purpose, contentType, byteSize, maxBytes: maxUploadBytes });
  if (validationError) {
    const status = validationError.includes("size") ? 413 : 415;
    return c.json({ error: validationError }, status);
  }
  if (!extension) return c.json({ error: "Unsupported file type" }, 415);
  if (purpose === "menu_image" && !String(body.entityId || "").trim()) {
    return c.json({ error: "A menu item ID is required for menu images" }, 400);
  }
  if (purpose === "menu_image") {
    const item = await pool.query(
      "SELECT 1 FROM public.airqr_restaurant_state s, LATERAL jsonb_array_elements(s.data->'menu') AS menu_item " +
      "WHERE s.restaurant_id=$1 AND menu_item->>'id'=$2 LIMIT 1",
      [restaurantId, String(body.entityId)],
    );
    if (!item.rowCount) return c.json({ error: "Menu item not found. Save the menu item before uploading its image." }, 404);
  }

  r2Ready();
  const fileId = randomUUID();
  const objectKey = buildR2ObjectKey(restaurantId, purpose, fileId, extension);
  const expiresAt = new Date(Date.now() + 10 * 60_000);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO public.airqr_files(id,restaurant_id,provider,bucket_name,object_key,original_filename,content_type,byte_size,purpose,entity_id,status,created_by_auth_user_id,expires_at) " +
      "VALUES($1,$2,'cloudflare_r2',$3,$4,$5,$6,$7,$8,$9,'pending',$10,$11)",
      [fileId, restaurantId, r2BucketName, objectKey, originalFilename, contentType, byteSize, purpose,
        body.entityId ? String(body.entityId) : null, who.userId, expiresAt],
    );
    await audit(client, restaurantId, who.userId, "file_upload_started", "file", fileId, {
      purpose, contentType, byteSize,
    });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  try {
    const uploadUrl = await presignR2Upload(objectKey, contentType, 300);
    return c.json({
      fileId, objectKey, uploadUrl, method: "PUT",
      headers: { "Content-Type": contentType },
      expiresAt: expiresAt.toISOString(),
    }, 201);
  } catch (error) {
    await pool.query(
      "UPDATE public.airqr_files SET status='rejected',updated_at=now() WHERE id=$1 AND status='pending'",
      [fileId],
    );
    throw error;
  }
});

app.post("/api/storage/uploads/:fileId/complete", async (c) => {
  const who = await identity(c.req.raw);
  const fileId = c.req.param("fileId");
  const lookup = await pool.query<{
    id: string; restaurant_id: string; object_key: string; content_type: string;
    byte_size: string; purpose: string; entity_id: string | null; status: string;
  }>(
    "SELECT id,restaurant_id,object_key,content_type,byte_size,purpose,entity_id,status " +
    "FROM public.airqr_files WHERE id=$1",
    [fileId],
  );
  if (!lookup.rowCount) return c.notFound();
  const file = lookup.rows[0];
  const m = await member(who.userId, file.restaurant_id);
  roles(m, ["owner", "manager"]);
  if (file.status !== "pending") return c.json({ error: "Upload is not pending" }, 409);
  if (file.purpose === "menu_image") {
    const item = await pool.query(
      "SELECT 1 FROM public.airqr_restaurant_state s, LATERAL jsonb_array_elements(s.data->'menu') AS menu_item " +
      "WHERE s.restaurant_id=$1 AND menu_item->>'id'=$2 LIMIT 1",
      [file.restaurant_id, file.entity_id],
    );
    if (!item.rowCount) return c.json({ error: "The menu item was removed before the image upload completed" }, 409);
  }
  r2Ready();
  const head = await r2Client!.send(new HeadObjectCommand({
    Bucket: r2BucketName, Key: file.object_key,
  }));
  const expectedBytes = Number(file.byte_size);
  if (Number(head.ContentLength) !== expectedBytes || String(head.ContentType || "").toLowerCase() !== file.content_type) {
    await r2Client!.send(new DeleteObjectCommand({ Bucket: r2BucketName, Key: file.object_key })).catch(() => {});
    await pool.query(
      "UPDATE public.airqr_files SET status='rejected',updated_at=now() WHERE id=$1 AND status='pending'",
      [fileId],
    );
    return c.json({ error: "Uploaded file size or content type did not match the upload request" }, 400);
  }
  await pool.query(
    "UPDATE public.airqr_files SET status='uploaded',uploaded_at=now(),expires_at=NULL,updated_at=now() " +
    "WHERE id=$1 AND restaurant_id=$2 AND status='pending'",
    [fileId, file.restaurant_id],
  );
  await pool.query(
    "INSERT INTO public.airqr_audit_log(restaurant_id,actor_auth_user_id,action,entity_type,entity_id,metadata) " +
    "VALUES($1,$2,'file_upload_completed','file',$3,$4::jsonb)",
    [file.restaurant_id, who.userId, fileId, JSON.stringify({ purpose: file.purpose, byteSize: expectedBytes })],
  );
  return c.json({ fileId, status: "uploaded" });
});

app.get("/api/storage/files/:fileId/url", async (c) => {
  const who = await identity(c.req.raw);
  const fileId = c.req.param("fileId");
  const result = await pool.query<{ restaurant_id: string; object_key: string; status: string }>(
    "SELECT restaurant_id,object_key,status FROM public.airqr_files WHERE id=$1",
    [fileId],
  );
  if (!result.rowCount || result.rows[0].status !== "uploaded") return c.notFound();
  const file = result.rows[0];
  const m = await member(who.userId, file.restaurant_id);
  roles(m, ["owner", "manager"]);
  return c.json({ url: await presignR2Download(file.object_key, 300), expiresIn: 300 });
});

app.delete("/api/storage/files/:fileId", async (c) => {
  const who = await identity(c.req.raw);
  const fileId = c.req.param("fileId");
  const result = await pool.query<{
    restaurant_id: string; object_key: string; purpose: string; entity_id: string | null; status: string;
  }>(
    "SELECT restaurant_id,object_key,purpose,entity_id,status FROM public.airqr_files WHERE id=$1",
    [fileId],
  );
  if (!result.rowCount || result.rows[0].status === "deleted") return c.notFound();
  const file = result.rows[0];
  const m = await member(who.userId, file.restaurant_id);
  roles(m, ["owner", "manager"]);
  r2Ready();
  await r2Client!.send(new DeleteObjectCommand({ Bucket: r2BucketName, Key: file.object_key }));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (file.purpose === "menu_image" && file.entity_id) {
      const state = await client.query<StateRow>(
        "SELECT data,version FROM public.airqr_restaurant_state WHERE restaurant_id=$1 FOR UPDATE",
        [file.restaurant_id],
      );
      if (state.rowCount) {
        const data = state.rows[0].data;
        const menu = data.menu.map((item) => {
          if (item.id !== file.entity_id || item.imageKey !== file.object_key) return item;
          const { imageKey: _imageKey, imageUrl: _imageUrl, ...rest } = item;
          return rest;
        });
        data.menu = menu;
        await client.query(
          "UPDATE public.airqr_restaurant_state SET data=$2::jsonb,version=version+1,updated_at=now() WHERE restaurant_id=$1",
          [file.restaurant_id, JSON.stringify(data)],
        );
        const profile = await client.query<RestaurantRow>(
          "SELECT id,slug,profile,owner_auth_user_id FROM public.airqr_restaurants WHERE id=$1",
          [file.restaurant_id],
        );
        await writeProjections(client, file.restaurant_id, profile.rows[0].profile, data);
      }
    }
    await client.query(
      "UPDATE public.airqr_files SET status='deleted',updated_at=now() WHERE id=$1",
      [fileId],
    );
    await audit(client, file.restaurant_id, who.userId, "file_deleted", "file", fileId, { purpose: file.purpose });
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  return c.json({ deleted: true });
});

async function cleanupExpiredR2Uploads() {
  r2Ready();
  const expired = await pool.query<{ id: string; object_key: string; purpose: string; restaurant_id: string }>(
    "SELECT id,object_key,purpose,restaurant_id FROM public.airqr_files " +
    "WHERE status='pending' AND expires_at < now() ORDER BY expires_at ASC LIMIT 200",
  );
  let expiredCount = 0;
  for (const file of expired.rows) {
    try {
      await r2Client!.send(new DeleteObjectCommand({ Bucket: r2BucketName, Key: file.object_key }));
      await pool.query(
        "UPDATE public.airqr_files SET status='expired',updated_at=now() WHERE id=$1 AND status='pending'",
        [file.id],
      );
      expiredCount++;
    } catch (error) {
      console.error("R2 expired upload cleanup failed", { fileId: file.id, error });
    }
  }

  const orphaned = await pool.query<{ id: string; object_key: string }>(
    "SELECT f.id,f.object_key FROM public.airqr_files f " +
    "JOIN public.airqr_restaurant_state s ON s.restaurant_id=f.restaurant_id " +
    "WHERE f.status='uploaded' AND f.purpose='menu_image' AND f.entity_id IS NOT NULL " +
    "AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(s.data->'menu') mi " +
    "WHERE mi->>'id'=f.entity_id AND mi->>'imageKey'=f.object_key) " +
    "ORDER BY f.created_at ASC LIMIT 200",
  );
  let orphanedCount = 0;
  for (const file of orphaned.rows) {
    try {
      await r2Client!.send(new DeleteObjectCommand({ Bucket: r2BucketName, Key: file.object_key }));
      await pool.query("UPDATE public.airqr_files SET status='deleted',updated_at=now() WHERE id=$1", [file.id]);
      orphanedCount++;
    } catch (error) {
      console.error("R2 orphan cleanup failed", { fileId: file.id, error });
    }
  }
  return { expiredUploadsDeleted: expiredCount, orphanedMenuImagesDeleted: orphanedCount };
}

app.post("/api/jobs/cleanup-r2-uploads",async(c)=>{
  const parsed=await parseTriggerDelivery(c.req.raw);
  if(!parsed.ok || parsed.invocation.type!=="schedule") return c.text("Unauthorized",401);
  return c.json(await cleanupExpiredR2Uploads());
});

app.post("/api/ai/menu-description",async(c)=>{
  const who=await identity(c.req.raw),body=await c.req.json<{restaurantId:string;name:string;category:string;keywords?:string}>();
  const m=await member(who.userId,body.restaurantId); roles(m,["owner","manager"]);
  const token=process.env.NEON_AI_GATEWAY_TOKEN,base=process.env.NEON_AI_GATEWAY_BASE_URL;
  if(!token||!base) return c.json({error:"AI Gateway is not configured"},503);
  const response=await fetch(base+"/v1/chat/completions",{
    method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},
    body:JSON.stringify({model:"claude-haiku-4-5",messages:[
      {role:"system",content:"Write concise appetizing menu descriptions. Do not invent ingredients, allergens or dietary claims. Return only the description."},
      {role:"user",content:"Dish: "+body.name+"\nCategory: "+body.category+"\nDetails: "+(body.keywords||"None")}
    ],max_tokens:100})
  });
  const result=await response.json().catch(()=>({})) as {choices?:{message?:{content?:string}}[];error?:{message?:string}};
  if(!response.ok) return c.json({error:result.error?.message||"AI Gateway request failed"},response.status as 400);
  return c.json({description:result.choices?.[0]?.message?.content?.trim()||""});
});
export default app;
