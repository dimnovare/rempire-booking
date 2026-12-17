/**
 * What the wizard's two pages read (docs/multi-business.md, M5): the
 * login (an owner), its words, where links start, the drafts it may
 * finish, and for a draft its state and the people of its other
 * businesses.
 */
import { draftState, myDrafts, ownsBusiness, peopleElsewhere } from "@/lib/admin/new-business";
import { askedUrl } from "@/lib/asked-url";
import { requireAdmin } from "@/lib/auth/current";
import { getBusinessById } from "@/lib/availability";
import { query } from "@/lib/db";
import { bookingOriginFor } from "@/lib/hosts";
import { getA } from "../../lang-server";
import { NB_WORDS } from "./words";
import type { WizardData } from "./wizard";

export type Loaded = { kind: "refused"; text: string } | { kind: "missing" } | { kind: "ok"; props: WizardData };

export async function loadWizard(id: string | null, askedStep: number | null): Promise<Loaded> {
  const [A, { user, business }] = await Promise.all([getA(), requireAdmin()]);
  const words = NB_WORDS[A.lang];
  if (user.role !== "owner") return { kind: "refused", text: words.ownersOnly };
  const origin = bookingOriginFor("new-business", await askedUrl());
  if (!id) {
    return { kind: "ok", props: { lang: A.lang, step: 1, origin, from: { id: business.id, name: business.name }, draft: null, elsewhere: [], drafts: await myDrafts(query, user.id) } };
  }
  if (!(await ownsBusiness(query, user.id, id))) return { kind: "missing" };
  const state = await draftState(query, id);
  if (!state) return { kind: "missing" };
  // «Как в REMPIRE»: the business it was started from, else the one this device has open
  const fromBiz = state.from ?? { id: business.id, name: business.name };
  const fromName = fromBiz.id === business.id ? business.name : ((await getBusinessById(query, fromBiz.id))?.name ?? fromBiz.name);
  // an open business opens on its check; a draft on the step after its last saved one; a step asked may be any saved one or the next
  const resume = state.status === "open" ? 6 : Math.min(state.step + 1, 6);
  const step = askedStep && askedStep >= 1 && askedStep <= 6 && askedStep <= Math.max(resume, state.step + 1) ? askedStep : resume;
  const elsewhere = step === 5 ? await peopleElsewhere(query, user.id, id) : [];
  return {
    kind: "ok",
    props: {
      lang: A.lang,
      step,
      origin,
      from: { id: fromBiz.id, name: fromName },
      draft: {
        id: state.id,
        slug: state.slug,
        name: state.name,
        kind: state.kind,
        status: state.status,
        locales: state.locales,
        where: state.where,
        company: state.company,
        week: state.week,
        services: state.services.map(({ name, durationMin, priceCents }) => ({ name, durationMin, priceCents })),
        people: state.people,
      },
      elsewhere,
      drafts: [],
    },
  };
}
