/**
 * Where the face is in a barber's photo, for the small round picture in the
 * window on a website (docs/booking-window.md): its middle from the left and
 * from the top, and the side of the square around it, all as parts of the
 * photo's width. A photo that is not here (one the salon uploaded) is shown
 * as everywhere else.
 */
const FACES: Record<string, [x: number, y: number, side: number]> = {
  "/barbers/renat.webp": [0.42, 0.27, 0.46],
  "/barbers/valentin.webp": [0.43, 0.43, 0.52],
  "/barbers/milena.webp": [0.45, 0.46, 0.84],
  "/barbers/slava.webp": [0.5, 0.46, 0.5],
  "/barbers/jevgeni.webp": [0.35, 0.44, 0.58],
};

/** The photo moved and made larger inside its circle, or null for a photo we know nothing about. */
export function closeUp(photoUrl: string) {
  const f = FACES[photoUrl];
  if (!f) return null;
  const [x, y, side] = f;
  const pc = (n: number) => `${((n / side) * 100).toFixed(1)}%`;
  return { width: pc(1), maxWidth: "none", height: "auto", marginLeft: pc(side / 2 - x), marginTop: pc(side / 2 - y) };
}
