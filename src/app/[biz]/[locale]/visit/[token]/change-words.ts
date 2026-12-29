import type { Copy } from "@/lib/i18n";

/** What «Move» and «Cancel» say (change-buttons.tsx): apart from them, as the visit page asks on the server. */
export type ChangeWords = {
  move: string;
  cancel: string;
  sure: string;
  yes: string;
  keep: string;
  call: string;
  lateTitle: string;
  lateMove: string;
  lateCancel: string;
  moveAnyway: string;
  cancelAnyway: string;
};

/** The buttons' words, from the page's own; `lateHours`: the salon's late_change_min in hours. */
export const changeWords = (c: Copy, lateHours: number): ChangeWords => ({
  move: c.moveBtn,
  cancel: c.cancel,
  sure: c.cancelSure,
  yes: c.cancelYes,
  keep: c.keep,
  call: c.callSalon,
  lateTitle: c.lateTitle(lateHours),
  lateMove: c.lateMove,
  lateCancel: c.lateCancel,
  moveAnyway: c.moveAnyway,
  cancelAnyway: c.cancelAnyway,
});
