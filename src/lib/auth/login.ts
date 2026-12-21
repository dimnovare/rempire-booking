/**
 * Staff login: a password, or a 6-digit code by e-mail as the backup
 * (Dim's choice, kickoff §2). Google comes when its OAuth client exists
 * (src/lib/auth/google.ts).
 *
 * Every answer to a stranger is the same: a wrong e-mail and a wrong
 * password both say «wrong e-mail or password», «send me a code» always
 * says «sent if the address is known», and the code form then says «wrong
 * code» and «code expired» to every address alike (a stranger's address
 * gets a code nobody can type). Tries are counted in auth_attempts:
 *   - password: 8 failures per e-mail or 30 per IP in 15 minutes ⇒ wait;
 *   - code: 5 tries per code, 10 minutes per code;
 *   - sending codes: 3 per e-mail and 10 per IP an hour, 6 per e-mail a
 *     day, and 30 letters a day for the whole install (LOGIN_CODE_DAILY_CAP).
 *
 * The install's day matters because the letters share the provider's plan
 * with the clients' confirmations (Resend's free plan: 100 a day): without
 * it one person asking codes all day would leave the clients without their
 * letters. Only letters that really went out (to a login) count there, so
 * a stranger typing made-up addresses cannot use the day up.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { hashPassword, passwordProblem, verifyPassword } from "../../../tools/password.mjs";
import type { Querier } from "../db";
import { emailTransport, sendEmail } from "../email";
import { loginCodeLetter } from "../letters";
import { staffUrl } from "../site";
import { backfillRights } from "./rights-store";
import { revokeOtherSessions, type Role } from "./sessions";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
export const LIMITS = {
  passwordPerEmail: 8,
  passwordPerIp: 30,
  passwordWindowMin: 15,
  codeTries: 5,
  codeTtlMin: 10,
  codeSendsPerEmail: 3,
  codeSendsPerIp: 10,
  codeSendWindowMin: 60,
  /** per e-mail in 24 hours, on top of the hour's 3 */
  codeSendsPerEmailDay: 6,
  /** letters in 24 hours for the whole install, unless LOGIN_CODE_DAILY_CAP says another (staging's testers may need more) */
  codeLettersPerDay: 30,
};

type Env = Record<string, string | undefined>;

/** The install's daily letters: LOGIN_CODE_DAILY_CAP when it is a whole number above 0, else LIMITS.codeLettersPerDay. */
export function loginCodeDailyCap(env: Env = process.env): number {
  const raw = String(env.LOGIN_CODE_DAILY_CAP ?? "").trim();
  const n = /^\d{1,6}$/.test(raw) ? Number(raw) : 0;
  return n > 0 ? n : LIMITS.codeLettersPerDay;
}

export const normalizeEmail = (s: unknown) => String(s ?? "").trim().toLowerCase();
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);

type UserRow = { id: string; password_hash: string | null; active: boolean };

async function failures(q: Querier, kind: string, col: "email" | "ip", value: string, sinceMs: number): Promise<number> {
  if (!value) return 0;
  const [r] = await q<{ n: number }>(`select count(*)::int as n from auth_attempts where kind = $1 and ${col} = $2 and not ok and at > $3`, [kind, value, new Date(sinceMs)]);
  return r?.n ?? 0;
}

async function record(q: Querier, kind: string, email: string, ip: string, ok: boolean, now: number) {
  await q("insert into auth_attempts (at, kind, email, ip, ok) values ($1, $2, $3, $4, $5)", [new Date(now), kind, email.slice(0, 254), ip.slice(0, 64), ok]);
}

export type LoginResult = { ok: true; userId: string } | { ok: false; code: "bad" | "wait" };

export async function loginWithPassword(q: Querier, emailRaw: string, password: string, ip: string, now = Date.now()): Promise<LoginResult> {
  const email = normalizeEmail(emailRaw);
  const since = now - LIMITS.passwordWindowMin * MIN;
  if ((await failures(q, "password", "email", email, since)) >= LIMITS.passwordPerEmail || (await failures(q, "password", "ip", ip, since)) >= LIMITS.passwordPerIp) {
    return { ok: false, code: "wait" };
  }
  const [u] = isEmail(email) ? await q<UserRow>("select id, password_hash, active from users where email = $1", [email]) : [];
  // the same scrypt work whether or not the user exists
  const match = await verifyPassword(String(password ?? ""), u?.password_hash ?? null);
  const ok = !!u && u.active && match;
  await record(q, "password", email, ip, ok, now);
  return ok ? { ok: true, userId: u.id } : { ok: false, code: "bad" };
}

const codeHash = (email: string, code: string) => createHash("sha256").update(`${email}:${code}`).digest("hex");

/**
 * «sent» covers a letter the provider refused too: answering otherwise only
 * for a login's address would tell a stranger which addresses are logins.
 * «disabled» (no e-mail on this deployment at all) is said to every
 * address alike.
 */
export type CodeSendResult = "sent" | "wait" | "disabled";

/**
 * «Send me a code». Says «sent» for an unknown address too; only a known,
 * active user gets a letter.
 */
export async function sendLoginCode(q: Querier, emailRaw: string, ip: string, now = Date.now(), send = sendEmail, env: Env = process.env): Promise<CodeSendResult> {
  const email = normalizeEmail(emailRaw);
  if (!isEmail(email)) return "sent";
  // no letter can go from here, to anyone: asked before the address is looked at
  if (emailTransport(env) === "disabled") return "disabled";
  const hour = new Date(now - LIMITS.codeSendWindowMin * MIN);
  const day = new Date(now - DAY);
  const [byEmail] = await q<{ hour: number; day: number }>(
    "select count(*) filter (where at > $2)::int as hour, count(*)::int as day from auth_attempts where kind = 'code_send' and email = $1 and at > $3",
    [email, hour, day],
  );
  const [byIp] = ip ? await q<{ n: number }>("select count(*)::int as n from auth_attempts where kind = 'code_send' and ip = $1 and at > $2", [ip, hour]) : [{ n: 0 }];
  // the letters that went out (ok: to a login) in 24 hours, whoever asked
  const [letters] = await q<{ n: number }>("select count(*)::int as n from auth_attempts where kind = 'code_send' and ok and at > $1", [day]);
  if (
    byEmail.hour >= LIMITS.codeSendsPerEmail ||
    byEmail.day >= LIMITS.codeSendsPerEmailDay ||
    byIp.n >= LIMITS.codeSendsPerIp ||
    letters.n >= loginCodeDailyCap(env)
  ) {
    return "wait";
  }
  const [u] = await q<UserRow>("select id, password_hash, active from users where email = $1", [email]);
  const known = !!u && u.active;
  // «ok» on a code_send row means a letter was sent: what the install's day counts
  await record(q, "code_send", email, ip, known, now);
  // A stranger's address gets a code too, one that is never sent and never
  // six digits: the code form then says «wrong code» and «code expired»
  // to every address alike, and never tells which ones have a login.
  const code = known ? String(randomInt(0, 1_000_000)).padStart(6, "0") : randomBytes(16).toString("hex");
  // one live code per address: a new one replaces the old
  await q("update login_codes set used_at = $2 where email = $1 and used_at is null", [email, new Date(now)]);
  await q("insert into login_codes (email, code_hash, expires_at, created_at) values ($1, $2, $3, $4)", [email, codeHash(email, code), new Date(now + LIMITS.codeTtlMin * MIN), new Date(now)]);
  if (!known) return "sent";
  try {
    // a letter to staff: its pictures come from the staff address (src/lib/site.ts)
    const letter = loginCodeLetter(code, LIMITS.codeTtlMin, staffUrl(env).origin);
    await send(email, letter.subject, letter, env);
  } catch (err) {
    // The provider refused (unverified sender, a bad key, an outage): the
    // log says so, never the address. The person is told «sent», as a
    // stranger's address is, and logs in by password meanwhile. A mail that
    // is down for everyone fails the clients' letters too, and the uptime
    // check (src/lib/health.ts) reports that.
    console.error("login code e-mail failed:", err instanceof Error ? err.message : err);
  }
  return "sent";
}

export type CodeLoginResult = { ok: true; userId: string } | { ok: false; code: "bad" | "expired" | "wait" };

export async function loginWithCode(q: Querier, emailRaw: string, codeRaw: string, ip: string, now = Date.now()): Promise<CodeLoginResult> {
  const email = normalizeEmail(emailRaw);
  const code = String(codeRaw ?? "").replace(/\s/g, "");
  const since = now - LIMITS.passwordWindowMin * MIN;
  if ((await failures(q, "code", "ip", ip, since)) >= LIMITS.passwordPerIp || (await failures(q, "code", "email", email, since)) >= LIMITS.passwordPerEmail) {
    return { ok: false, code: "wait" };
  }
  // Claim one try in one statement: parallel requests each take their own
  // try, so a code never gets more than codeTries comparisons.
  const [c] = await q<{ id: string; code_hash: string; attempts: number }>(
    `update login_codes set attempts = attempts + 1
      where id = (select id from login_codes where email = $1 and used_at is null order by created_at desc limit 1 for update)
        and expires_at > $2 and attempts < $3
      returning id, code_hash, attempts`,
    [email, new Date(now), LIMITS.codeTries],
  );
  if (!c) {
    // none, expired, or out of tries: that code is done
    await q("update login_codes set used_at = $2 where email = $1 and used_at is null", [email, new Date(now)]);
    await record(q, "code", email, ip, false, now);
    return { ok: false, code: "expired" };
  }
  if (!/^\d{6}$/.test(code) || codeHash(email, code) !== c.code_hash) {
    await record(q, "code", email, ip, false, now);
    return { ok: false, code: c.attempts >= LIMITS.codeTries ? "expired" : "bad" };
  }
  // single use: of two parallel right answers, only one gets the row
  const [used] = await q<{ id: string }>("update login_codes set used_at = $2 where id = $1 and used_at is null returning id", [c.id, new Date(now)]);
  const [u] = used ? await q<UserRow>("select id, password_hash, active from users where email = $1", [email]) : [];
  await record(q, "code", email, ip, !!u?.active, now);
  return u?.active ? { ok: true, userId: u.id } : { ok: false, code: used ? "bad" : "expired" };
}

/** A new password for a logged-in user; their other devices are logged out. */
export async function changePassword(
  q: Querier,
  userId: string,
  sessionId: string | null,
  current: string | null,
  next: string,
): Promise<"ok" | "short" | "long" | "wrong"> {
  const problem = passwordProblem(next);
  if (problem) return problem as "short" | "long";
  const [u] = await q<UserRow>("select id, password_hash, active from users where id = $1", [userId]);
  if (!u) return "wrong";
  // a user who logged in by code and has no password yet sets one without the old
  if (u.password_hash && !(await verifyPassword(String(current ?? ""), u.password_hash))) return "wrong";
  await q("update users set password_hash = $2, updated_at = now() where id = $1", [userId, await hashPassword(next)]);
  await revokeOtherSessions(q, userId, sessionId);
  return "ok";
}

export type UserInput = { email: string; name: string; role: Role; staffId: string | null; password?: string | null };

/**
 * The owner adds a login (a barber, the front desk). A password is optional:
 * the code works without one. `staffId` is the barber the login is: always
 * for a barber's login, and for an owner or admin who cuts too (Renat), so
 * the app opens on his own day and his column's pushes reach him.
 *
 * The new login starts with the rights its role had before there were
 * rights (src/lib/auth/rights-store.ts): written here, at once. They are
 * then changed on its own page under «Доступ».
 *
 * `by`: who added it from «Доступ», and the role he picked (its code,
 * rights-catalogue.ts): «Изменения данных» shows «Вход · Создание» with
 * both. Without it (seeds, tests) no history row.
 */
export async function createUser(q: Querier, businessId: string, input: UserInput, by?: { actor: string; preset: string }): Promise<{ ok: true; id: string } | { ok: false; field: string }> {
  const email = normalizeEmail(input.email);
  if (!isEmail(email)) return { ok: false, field: "email" };
  if (!["owner", "admin", "staff"].includes(input.role)) return { ok: false, field: "role" };
  const name = String(input.name ?? "").trim().slice(0, 120);
  const pw = input.password ? String(input.password) : "";
  if (pw && passwordProblem(pw)) return { ok: false, field: "password" };
  const [row] = await q<{ id: string }>(
    `insert into users (business_id, email, name, role, staff_id, password_hash)
     values ($1, $2, $3, $4, $5, $6) on conflict (email) do nothing returning id`,
    [businessId, email, name, input.role, input.staffId || null, pw ? await hashPassword(pw) : null],
  );
  if (!row) return { ok: false, field: "email_taken" };
  // its place in this business (060_memberships.sql); the old columns above stay until they are dropped
  await q(
    `insert into memberships (user_id, business_id, role, staff_id) values ($1, $2, $3, $4) on conflict (user_id, business_id) do nothing`,
    [row.id, businessId, input.role, input.staffId || null],
  );
  await backfillRights(q, businessId);
  if (by) {
    await q(`insert into audit (actor, entity, entity_id, action, after, business_id) values ($1, 'user', $2, 'create', $3::jsonb, $4)`, [
      by.actor,
      row.id,
      JSON.stringify({ email, role: by.preset, ...(input.staffId ? { staffId: input.staffId } : {}) }),
      businessId,
    ]);
  }
  return { ok: true, id: row.id };
}

/**
 * Link an owner's or admin's login to the barber he is, or unlink it
 * (`staffId` null). Only a barber of the same business. A barber's own
 * login keeps its barber: that one is switched off and added anew.
 * `actor`: a real change gets a history row, «Вход · Изменение», barber
 * before → after.
 */
export async function setUserStaff(q: Querier, businessId: string, userId: string, staffId: string | null, actor?: string): Promise<boolean> {
  const rows = await q<{ id: string; was: string | null }>(
    `with o as (select staff_id::text as was from memberships where user_id = $1 and business_id = $2)
     update memberships m set staff_id = $3::uuid
      where m.user_id = $1 and m.business_id = $2 and m.role in ('owner', 'admin') and m.removed_at is null
        and exists (select 1 from users u where u.id = m.user_id and u.deleted_at is null)
        and ($3::uuid is null or exists (select 1 from staff s where s.id = $3::uuid and s.business_id = $2))
      returning m.user_id as id, (select was from o)`,
    [userId, businessId, staffId],
  );
  if (!rows.length) return false;
  if (actor && rows[0].was !== staffId) {
    await q(`insert into audit (actor, entity, entity_id, action, before, after, business_id) values ($1, 'user', $2, 'edit', $3::jsonb, $4::jsonb, $5)`, [
      actor,
      userId,
      JSON.stringify({ staffId: rows[0].was }),
      JSON.stringify({ staffId }),
      businessId,
    ]);
  }
  return true;
}

/**
 * Switch a login of this business on or off; off ends its sessions. False if no such login here.
 * (That an owner always stays is the door's rule, account/actions.ts: nobody
 * switches himself off, and an owner's login is switched only by an owner.)
 * `actor`: a real switch gets a history row, «Вход · Отключение» or
 * «Включение».
 */
export async function setUserActive(q: Querier, businessId: string, userId: string, active: boolean, actor?: string): Promise<boolean> {
  const hit = await q<{ id: string; was: boolean }>(
    `with o as (select active as was from member_logins where id = $1 and business_id = $2)
     update memberships m set active = $3 where m.user_id = $1 and m.business_id = $2 and m.removed_at is null
        and exists (select 1 from users u where u.id = m.user_id and u.deleted_at is null)
      returning m.user_id as id, (select was from o)`,
    [userId, businessId, active],
  );
  if (!hit.length) return false;
  // the login itself may log in while it is on in any business (users.active); off everywhere ends its sessions
  const [left] = await q<{ on: boolean }>(
    `update users u set active = exists (select 1 from memberships m where m.user_id = u.id and m.active and m.removed_at is null), updated_at = now()
      where u.id = $1 returning active as on`,
    [userId],
  );
  if (!left?.on) await revokeOtherSessions(q, userId, null);
  if (actor && hit[0].was !== active) {
    await q(`insert into audit (actor, entity, entity_id, action, business_id) values ($1, 'user', $2, $3, $4)`, [actor, userId, active ? "on" : "off", businessId]);
  }
  return true;
}

/** How long «Вернуть» can bring a deleted login back. The toast shows it for 10 seconds; the server allows a slow click. */
export const RESTORE_MINUTES = 10;

/**
 * «Удалить вход» (048_user_delete.sql): the login leaves every list and can
 * never log in again, but its row stays, for the visits, sales, invoices
 * and history that name it. Its e-mail is freed for a new login (the row's
 * becomes «deleted-<id>@deleted.invalid»: no code or password reaches it),
 * its Google link is cleared, it is off and every session of it ends. What
 * it was is kept in `deleted_was` for «Вернуть». The change history gets a
 * «Удаление» row by `actorId`. False if no such login here.
 * (Whose login may be deleted is the door's rule, account/actions.ts.)
 */
export async function deleteUser(q: Querier, businessId: string, userId: string, actorId: string): Promise<boolean> {
  // this business's place first (060_memberships.sql); the login goes only when no place is left
  const hit = await q<{ id: string }>(
    `with d as (
       update memberships m set removed_at = now()
        where m.user_id = $1 and m.business_id = $2 and m.removed_at is null
          and exists (select 1 from users u where u.id = m.user_id and u.deleted_at is null)
        returning m.user_id as id)
     insert into audit (actor, entity, entity_id, action, business_id) select $3, 'user', id, 'delete', $2::uuid from d returning entity_id as id`,
    [userId, businessId, actorId],
  );
  if (!hit.length) return false;
  const [rest] = await q<{ n: number }>("select count(*)::int as n from memberships where user_id = $1 and removed_at is null", [userId]);
  if (rest.n > 0) return true;
  await q(
    `update users
        set deleted_at = now(),
            deleted_was = jsonb_build_object('email', email, 'google_sub', google_sub, 'active', active),
            email = 'deleted-' || id::text || '@deleted.invalid', google_sub = null, active = false, updated_at = now()
      where id = $1 and deleted_at is null`,
    [userId],
  );
  await revokeOtherSessions(q, userId, null);
  return true;
}

/**
 * «Вернуть» after «Удалить вход»: the login as it was (its e-mail, Google
 * link, on or off, its rights), within RESTORE_MINUTES. "taken": a new
 * login has its e-mail meanwhile; "gone": too late, or no such deleted
 * login here.
 */
export async function restoreUser(q: Querier, businessId: string, userId: string, actorId: string, now = Date.now()): Promise<"ok" | "taken" | "gone"> {
  const [m] = await q<{ removed_at: Date; tombstoned: boolean }>(
    `select m.removed_at, (u.deleted_at is not null) as tombstoned from memberships m join users u on u.id = m.user_id
      where m.user_id = $1 and m.business_id = $2 and m.removed_at is not null`,
    [userId, businessId],
  );
  if (!m || now - new Date(m.removed_at).getTime() > RESTORE_MINUTES * 60_000) return "gone";
  // the login still works elsewhere: only its place here comes back
  if (!m.tombstoned) {
    const back = await q<{ id: string }>(
      `with r as (update memberships set removed_at = null where user_id = $1 and business_id = $2 and removed_at is not null returning user_id as id)
       insert into audit (actor, entity, entity_id, action, business_id) select $3, 'user', id, 'restore', $2::uuid from r returning entity_id as id`,
      [userId, businessId, actorId],
    );
    return back.length ? "ok" : "gone";
  }
  const [u] = await q<{ was: { email?: string; google_sub?: string | null; active?: boolean }; deleted_at: Date }>(
    "select deleted_was as was, deleted_at from users where id = $1 and deleted_at is not null",
    [userId],
  );
  if (!u || !u.was?.email || now - new Date(u.deleted_at).getTime() > RESTORE_MINUTES * 60_000) return "gone";
  try {
    const hit = await q<{ id: string }>(
      `with r as (
         update users
            set email = $3::text,
                google_sub = case when exists (select 1 from users o where o.google_sub = $4::text) then null else $4::text end,
                active = $5::boolean, deleted_at = null, deleted_was = null, updated_at = now()
          where id = $1 and deleted_at is not null
            and exists (select 1 from memberships m where m.user_id = $1 and m.business_id = $2)
            and not exists (select 1 from users o where o.email = $3::text)
          returning id),
       p as (update memberships set removed_at = null where user_id = $1 and business_id = $2 and exists (select 1 from r) returning user_id)
       insert into audit (actor, entity, entity_id, action, business_id) select $6, 'user', id, 'restore', $2::uuid from r returning entity_id as id`,
      [userId, businessId, u.was.email, u.was.google_sub ?? null, u.was.active === true, actorId],
    );
    return hit.length ? "ok" : "taken";
  } catch (e) {
    // a new login took the e-mail at the same moment
    if ((e as { code?: string }).code === "23505") return "taken";
    throw e;
  }
}

export type UserListItem = { id: string; email: string; name: string; role: Role; staffId: string | null; active: boolean; hasPassword: boolean; lastLoginAt: string | null };

export async function listUsers(q: Querier, businessId: string): Promise<UserListItem[]> {
  const rows = await q<{ id: string; email: string; name: string; role: Role; staff_id: string | null; active: boolean; has_password: boolean; last_login_at: Date | null }>(
    `select id, email, name, role, staff_id, active, (password_hash is not null) as has_password, last_login_at
       from member_logins where business_id = $1 and deleted_at is null order by active desc, role, email`,
    [businessId],
  );
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    name: r.name,
    role: r.role,
    staffId: r.staff_id,
    active: r.active,
    hasPassword: r.has_password,
    lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null,
  }));
}
