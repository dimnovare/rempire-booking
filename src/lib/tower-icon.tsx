/**
 * The tower as a square app icon (the shop's mark, recoloured only:
 * docs/brand.md). Two apps use it (docs/apps.md), so a phone that has both
 * tells them apart at a glance:
 *
 *   the staff app    dark tower on white   src/app/b/icons
 *   the client app   white tower on black  src/app/icons, src/app/[biz]/[locale]/apple-icon.tsx
 */
import { ImageResponse } from "next/og";
import { TOWER_PATH } from "@/components/brand";

// the tower's own box (public/brand/rempire-tower.svg)
const TOWER_BOX = { x: 292.24, y: 171.22, w: 265.18, h: 409.8 };

export type TowerIcon = { size: number; /** null: nothing behind the tower */ bg: string | null; fg: string; /** tower height as a share of the square */ fill: number };

export function towerIcon(icon: TowerIcon): ImageResponse {
  const h = Math.round(icon.size * icon.fill);
  const w = Math.round((h * TOWER_BOX.w) / TOWER_BOX.h);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: icon.bg ?? "transparent" }}>
        <svg width={w} height={h} viewBox={`${TOWER_BOX.x} ${TOWER_BOX.y} ${TOWER_BOX.w} ${TOWER_BOX.h}`}>
          <path fill={icon.fg} d={TOWER_PATH} />
        </svg>
      </div>
    ),
    { width: icon.size, height: icon.size, headers: { "Cache-Control": "public, max-age=86400" } },
  );
}

/**
 * Another business's app icon (docs/multi-business.md, M4): its logo on
 * white, or the first letter of its name on its colour (REMPIRE's dark
 * disc colour when it has none). Never the tower: that is REMPIRE's.
 * `inset`: the share of the square the mark fills (smaller for Android's
 * shaped icon, so a circle never cuts it).
 */
export function letterIcon(o: { size: number; letter: string; bg: string | null; logo: string | null; inset: number }): ImageResponse {
  const fg = o.bg && isLight(o.bg) ? "#111111" : "#ffffff";
  const box = Math.round(o.size * o.inset);
  return new ImageResponse(
    o.logo ? (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#ffffff" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={o.logo} width={box} height={box} style={{ objectFit: "contain" }} alt="" />
      </div>
    ) : (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: o.bg ?? "#1f1f1f", color: fg, fontSize: Math.round(box * 0.62), fontWeight: 700 }}>
        {o.letter}
      </div>
    ),
    { width: o.size, height: o.size, headers: { "Cache-Control": "public, max-age=3600" } },
  );
}

function isLight(hex: string): boolean {
  const n = parseInt(hex.replace("#", ""), 16);
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) > 150;
}
