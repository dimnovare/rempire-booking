# The booking in a window on a website

Asked for by rempire.ee's developer on 31.12.2026, agreed by Renat on 02.01.2027. On rempire.ee from the
switch night on (`docs/switch-night.md`).

A website's «Book now» link opens our own booking in a window over its page,
so the client never leaves it. There is one booking: prices, free times, the
SMS code and the consent stay here, and the website holds no rules of its own.

## What the website adds

    <script src="https://booking.rempire.ee/booking-window.js" async></script>

Its buttons stay ordinary links (`https://booking.rempire.ee/en?b=renat`).
A plain click opens the window. Without the script, with ctrl, or when the
window does not answer within 8 seconds, the link works as any link does.

## What is ours

- `public/booking-window.js`: the window itself (a sheet on a phone, a centred
  window on a computer); Back, Esc, the cross and a click beside it close it.
- `/{locale}/window?b=<barber>`: the usual flow, from the services on, with the
  barber and a cross on top.
- `BOOKING_WINDOW_SITES` (https origins, comma-separated): the only websites
  that may show that one page. Every other page stays closed to all
  (`src/lib/frame-policy.ts`).
  It is read when the app is built: after a change, deploy again.

To take the window off a website: remove the line from it. Its buttons then
open the booking in a tab, as before.

## Tried on 02.01.2027

Made-up visits booked to the end inside the real rempire.ee page with the one
line added (in a test browser only): computer, Android and iPhone views, in
three languages, 9 of 9. Pulled down with a finger, Back, Esc, the cross, a
click beside it: all close it. A website not on the list gets the plain link.

On the same main domain the browser remembers the client («My visits»). On
another domain it does not: the booking works, the memory does not.

The sample for Renat (diipsolutions.eu/rempire-ee-booking/) is these same
screens with made-up answers.

## Left to do

- Android types the SMS code in by itself only when the SMS names both
  addresses (`@rempire.ee #1234 @booking.rempire.ee`); until then it is typed.
- The sites as a setting of each business instead of a variable.
- Barbers, prices and the next free time as open data for a website to show
  beside its buttons (tried in the trial; needs a limit on how often it is asked).
