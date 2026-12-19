/**
 * What a «Ещё» tile shows: the section's icon in a small square, its name,
 * and the few words under it. No hooks: the page (a server component) and
 * the group tiles (group-tile.tsx, a client one) both draw it.
 */
import { SectionIcon } from "../sections";

export function TileFace({ icon, label, hint }: { icon: string; label: string; hint?: string }) {
  return (
    <>
      <span className="mo-ic" aria-hidden="true">
        <SectionIcon name={icon} size={17} />
      </span>
      <span className="tx">
        <b>{label}</b>
        {hint && <small>{hint}</small>}
      </span>
    </>
  );
}
