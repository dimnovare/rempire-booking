/**
 * /admin/settings/brand «Бренд и фото», the first page of «Настройки →
 * Локация» (docs/altegio-pages.md, «Бренд» and «Галерея»): the salon's name
 * in online booking, its words in three languages, its logo and, since
 * round 21 (board 2), the gallery: up to eight photos on the salon's page,
 * at #gallery. The page is brand-view.tsx.
 */
import { Suspense } from "react";
import { Wait } from "../../../lang";
import { loadLocation } from "../load";
import { BrandView } from "./brand-view";

export default function BrandPage() {
  return (
    <main className="adm-page adm-wide adm-loc">
      <Suspense fallback={<Wait />}>
        <Loaded />
      </Suspense>
    </main>
  );
}

async function Loaded() {
  return loadLocation((loc, view) => <BrandView initial={{ name: loc.name, about: loc.about }} logo={loc.logo} photos={loc.photos} view={view} />);
}
