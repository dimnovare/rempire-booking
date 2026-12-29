/**
 * This browser's notifications in one business: its three switches
 * (docs/client-app.md; src/lib/client-push.ts).
 *
 *   POST  /api/me/phone  { endpoint }              is it on, and which switches
 *   PUT   /api/me/phone  { subscription, label }   it hears of every visit of the number signed in
 *   PATCH /api/me/phone  { endpoint, group, on }   one switch
 *
 * The push address is the browser's own secret, made by it and known to
 * nobody else, so it is the key to its own switches, signed in or not (a
 * phone turned on by a visit's link has no sign-in). It goes in the body,
 * never in the address, so no log keeps it.
 *
 *   200 { on: false } | { on: true, switches: { visits, greetings, news } }
 *   401 signin         PUT with nobody signed in
 *   404 not_found      PATCH for a browser that is not on
 *   409 off            the salon sends no notifications
 *   422 subscription | group
 */
import { clientPushOffered, phoneSwitches, PUSH_GROUPS, saveClientPhone, setPhoneSwitch, type PushGroup } from "@/lib/client-push";
import { answer, meRequest, signedIn } from "@/lib/client-request";
import { query } from "@/lib/db";
import { cleanSubscription } from "@/lib/push";

const state = async (businessId: string, endpoint: string) => {
  const switches = await phoneSwitches(query, businessId, endpoint);
  return answer(switches ? { on: true, switches } : { on: false });
};

export async function POST(request: Request) {
  const r = await meRequest(request);
  if (r instanceof Response) return r;
  return state(r.business.id, String(r.body.endpoint ?? ""));
}

export async function PUT(request: Request) {
  const r = await meRequest(request);
  if (r instanceof Response) return r;
  const session = await signedIn(r.business);
  if (!session) return answer({ error: "signin" }, 401);
  if (!(await clientPushOffered(query, r.business.id))) return answer({ error: "off" }, 409);
  const sub = cleanSubscription(r.body.subscription, r.body.label);
  if (!sub) return answer({ error: "subscription" }, 422);
  await saveClientPhone(query, r.business.id, sub, session.id);
  return state(r.business.id, sub.endpoint);
}

export async function PATCH(request: Request) {
  const r = await meRequest(request);
  if (r instanceof Response) return r;
  const group = PUSH_GROUPS.find((g) => g === r.body.group) as PushGroup | undefined;
  if (!group || typeof r.body.on !== "boolean") return answer({ error: "group" }, 422);
  const endpoint = String(r.body.endpoint ?? "");
  if (!(await setPhoneSwitch(query, r.business.id, endpoint, group, r.body.on))) return answer({ error: "not_found" }, 404);
  return state(r.business.id, endpoint);
}
