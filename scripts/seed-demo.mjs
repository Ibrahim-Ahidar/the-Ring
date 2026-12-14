// Seeds three demo accounts and a few conversations (text, an image, reactions).
// Idempotent: re-running reuses the accounts and skips rows that already exist.
//
// Usage (from apps/web, so .env.local is found; the service role key stays in env):
//   node ../../scripts/seed-demo.mjs
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Refuses a non-local
// project unless DEMO_SEED_ALLOW_REMOTE=1 (production waits on issue #259).
//
// DEMO ONLY: the password below is public and belongs to throwaway demo accounts.
// Never reuse it for a real account. The accounts carry app_metadata.demo = true,
// which the 20261026000000_demo_account_guards migration uses to block password/email
// changes and account deletion.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

import { createClient } from "@supabase/supabase-js";

const DEMO_PASSWORD = process.env.DEMO_PASSWORD || "PulseDemo2026";

const PEOPLE = [
  { key: "maya", username: "demo_maya", name: "Maya Demo", bio: "Demo account. Coffee and cameras.", rgb: [233, 120, 90] },
  { key: "omar", username: "demo_omar", name: "Omar Demo", bio: "Demo account. Hiking enthusiast.", rgb: [70, 140, 210] },
  { key: "lena", username: "demo_lena", name: "Lena Demo", bio: "Demo account. Reads too much.", rgb: [110, 180, 120] },
].map((p) => ({ ...p, email: `${p.username}@pulse.test` }));

function loadEnv(file) {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .map((line) => line.match(/^([A-Z0-9_]+)=(.*)$/))
      .filter(Boolean)
      .map(([, key, value]) => [key, value.trim()]),
  );
}

const env = { ...loadEnv(".env.local"), ...process.env };
const dryRun = env.DEMO_DRY_RUN === "1";
const url = dryRun ? "http://127.0.0.1:54321" : env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = dryRun ? "dry-run" : env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required (env or .env.local).");
  process.exit(1);
}
const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|host\.docker\.internal)(:|\/|$)/.test(url);
if (!isLocal && env.DEMO_SEED_ALLOW_REMOTE !== "1") {
  console.error(`Refusing to seed non-local project ${url}. Set DEMO_SEED_ALLOW_REMOTE=1 to override.`);
  process.exit(1);
}

// DEMO_DRY_RUN=1 swaps in an in-memory stub that records calls, so the script logic can be
// exercised without any Supabase project.
function dryRunClient() {
  const users = new Map();
  const calls = [];
  const ok = (data = null) => Promise.resolve({ data, error: null });
  const table = (name) => ({
    upsert: (row) => (calls.push([name, "upsert", [].concat(row).length]), ok()),
    update: () => ({ eq: () => (calls.push([name, "update"]), ok()) }),
  });
  return {
    calls,
    from: table,
    storage: { from: (b) => ({ upload: (path, buf) => (calls.push([`storage:${b}`, path, buf.length]), ok()) }) },
    auth: {
      admin: {
        listUsers: () => ok({ users: [...users.values()] }),
        createUser: (u) => {
          const user = { id: uuidFor(`user:${u.email}`), email: u.email, app_metadata: u.app_metadata };
          users.set(u.email, user);
          return ok({ user });
        },
        updateUserById: () => ok(),
      },
    },
  };
}

const admin = dryRun
  ? dryRunClient()
  : createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

function check(error, what) {
  if (error) throw new Error(`${what}: ${error.message}`);
}

// Stable uuid derived from a label, so reruns hit the same rows.
function uuidFor(label) {
  const h = createHash("sha1").update(`pulse-demo:${label}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// --- tiny PNG encoder (solid disc on a light background) -------------------
const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function makePng(w, h, rgb, bg = [245, 245, 247]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x += 1) {
      const inside = (x - w / 2) ** 2 + (y - h / 2) ** 2 < (Math.min(w, h) * 0.4) ** 2;
      const shade = inside ? 1 - (y / h) * 0.25 : 1;
      const px = (inside ? rgb : bg).map((v) => Math.round(v * shade));
      raw[row + 1 + x * 3] = px[0];
      raw[row + 2 + x * 3] = px[1];
      raw[row + 3 + x * 3] = px[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- accounts ---------------------------------------------------------------
async function findUserByEmail(email) {
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    check(error, "listUsers");
    const match = data.users.find((u) => u.email === email);
    if (match || data.users.length < 200) return match ?? null;
  }
}

const ids = {};
for (const p of PEOPLE) {
  let user = await findUserByEmail(p.email);
  if (!user) {
    const { data, error } = await admin.auth.admin.createUser({
      email: p.email,
      password: DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: { username: p.username, display_name: p.name },
      app_metadata: { demo: true },
    });
    check(error, `createUser ${p.email}`);
    user = data.user;
    console.log(`created ${p.email}`);
  } else {
    if (user.app_metadata?.demo !== true) {
      const { error } = await admin.auth.admin.updateUserById(user.id, {
        app_metadata: { ...user.app_metadata, demo: true },
      });
      check(error, `flag ${p.email}`);
    }
    console.log(`exists  ${p.email}`);
  }
  ids[p.key] = user.id;

  const avatarPath = `avatars/${user.id}/demo-avatar.png`;
  const { error: upErr } = await admin.storage
    .from("avatars")
    .upload(`${user.id}/demo-avatar.png`, makePng(128, 128, p.rgb), { contentType: "image/png", upsert: true });
  check(upErr, `avatar ${p.key}`);
  const { error: profErr } = await admin
    .from("profiles")
    .update({ display_name: p.name, bio: p.bio, avatar_url: avatarPath, discoverable: true })
    .eq("id", user.id);
  check(profErr, `profile ${p.key}`);
}

// --- conversations ----------------------------------------------------------
async function ensureConversation(label, { type, title, owner, members }) {
  const id = uuidFor(`conv:${label}`);
  const row = { id, type, title: title ?? null, created_by: ids[owner] };
  if (type === "direct") {
    const [a, b] = members.map((m) => ids[m]).sort();
    row.direct_pair_key = `${a}:${b}`;
  }
  const { error } = await admin.from("conversations").upsert(row, { onConflict: "id", ignoreDuplicates: true });
  check(error, `conversation ${label}`);
  const { error: memErr } = await admin.from("conversation_members").upsert(
    members.map((m) => ({ conversation_id: id, user_id: ids[m], role: m === owner && type === "group" ? "owner" : "member" })),
    { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
  );
  check(memErr, `members ${label}`);
  return id;
}

const lastMessage = new Map();
let clock = Date.now() - 3 * 24 * 3600 * 1000;
async function say(conv, label, from, body, extra = {}) {
  clock += 7 * 60 * 1000;
  const id = uuidFor(`msg:${label}`);
  const row = {
    id,
    conversation_id: conv,
    sender_id: ids[from],
    client_id: uuidFor(`client:${label}`),
    type: extra.type ?? "text",
    body,
    created_at: new Date(clock).toISOString(),
    metadata: extra.metadata ?? {},
    reply_to_id: extra.replyTo ? uuidFor(`msg:${extra.replyTo}`) : null,
  };
  const { error } = await admin.from("messages").upsert(row, { onConflict: "id", ignoreDuplicates: true });
  check(error, `message ${label}`);
  lastMessage.set(conv, { id, at: row.created_at });
  for (const [who, emoji] of extra.reactions ?? []) {
    const { error: rErr } = await admin
      .from("message_reactions")
      .upsert({ message_id: id, user_id: ids[who], emoji }, { onConflict: "message_id,user_id,emoji", ignoreDuplicates: true });
    check(rErr, `reaction ${label}`);
  }
  return id;
}

async function sendImage(conv, label, from, caption, rgb) {
  const png = makePng(640, 400, rgb, [230, 236, 245]);
  const storagePath = `${conv}/${uuidFor(`file:${label}`)}`;
  const { error: upErr } = await admin.storage
    .from("attachments")
    .upload(storagePath, png, { contentType: "image/png", upsert: true });
  check(upErr, `upload ${label}`);
  const id = await say(conv, label, from, caption, {
    type: "image",
    metadata: { upload: "ready", object_verified: "true" },
    reactions: [],
  });
  const { error } = await admin.from("attachments").upsert(
    { id: uuidFor(`att:${label}`), message_id: id, storage_path: storagePath, mime_type: "image/png", size_bytes: png.length, file_name: "demo.png", width: 640, height: 400 },
    { onConflict: "id", ignoreDuplicates: true },
  );
  check(error, `attachment ${label}`);
  return id;
}

const mayaOmar = await ensureConversation("maya-omar", { type: "direct", owner: "maya", members: ["maya", "omar"] });
await say(mayaOmar, "mo1", "maya", "Hey Omar! Did you see the forecast for Saturday?");
await say(mayaOmar, "mo2", "omar", "Clear skies all day. Perfect for the ridge trail.", { reactions: [["maya", "🎉"]] });
await say(mayaOmar, "mo3", "maya", "Count me in. I will bring the good coffee.", { reactions: [["omar", "❤️"], ["omar", "☕"]] });
await sendImage(mayaOmar, "mo4", "omar", "Last time up there. Same view waiting for us.", [90, 160, 200]);
await say(mayaOmar, "mo5", "maya", "That view is unreal.", { replyTo: "mo4", reactions: [["omar", "👍"]] });

const mayaLena = await ensureConversation("maya-lena", { type: "direct", owner: "lena", members: ["maya", "lena"] });
await say(mayaLena, "ml1", "lena", "Finished the book you lent me. That ending!");
await say(mayaLena, "ml2", "maya", "Right? I did not see it coming.", { reactions: [["lena", "😮"]] });
await say(mayaLena, "ml3", "lena", "Lunch on Friday to talk about it properly?", { reactions: [["maya", "👍"]] });

const group = await ensureConversation("weekend", { type: "group", title: "Weekend plans", owner: "maya", members: ["maya", "omar", "lena"] });
await say(group, "g1", "maya", "Welcome to the demo group. Say hi!");
await say(group, "g2", "lena", "Hi everyone. Reactions and replies all work here.", { reactions: [["omar", "👋"], ["maya", "👋"]] });
await say(group, "g3", "omar", "Saturday hike, then dinner. Who is in?", { reactions: [["maya", "🙌"], ["lena", "🙌"]] });

for (const [conv, last] of lastMessage) {
  const { error } = await admin
    .from("conversations")
    .update({ last_message_id: last.id, last_message_at: last.at, updated_at: last.at })
    .eq("id", conv);
  check(error, "conversation last message");
}

if (dryRun) console.log(`dry run: ${admin.calls.length} writes recorded`);
console.log(`Demo seed done. Logins (DEMO ONLY, public password): ${PEOPLE.map((p) => p.email).join(", ")}`);
