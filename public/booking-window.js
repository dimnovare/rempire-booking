/**
 * The booking in a window over a website's own page (docs/booking-window.md). One line on the website:
 *   <script src="https://booking.rempire.ee/booking-window.js" async></script>
 * Its «Book now» links stay ordinary links to the booking (/en?b=renat). A plain click on one opens the
 * window; with ctrl, in a new tab, without this script, or when the window does not answer, the link works
 * as any link does. Works with links drawn later (React), and asks nothing of the page's own styles.
 */
(() => {
  const me = document.currentScript;
  if (!me || !me.src || typeof HTMLDialogElement === "undefined" || !HTMLDialogElement.prototype.showModal) return;
  const home = new URL(me.src).origin;
  const NAME = { ru: "Онлайн-запись", et: "Broneerimine", en: "Booking" };
  const CSS = `
dialog{position:fixed;inset:0;width:480px;max-width:none;height:min(780px,calc(100dvh - 40px));max-height:none;margin:auto;padding:0;border:0;border-radius:24px;background:#fff;overflow:hidden}
dialog[open]{animation:up .24s ease-out}
dialog::backdrop{background:rgba(0,0,0,.62)}
iframe{display:block;width:100%;height:100%;border:0}
.bar,.grip{display:none}
@keyframes up{from{transform:translateY(28px);opacity:0}}
@media (max-width:640px){
dialog{inset:auto 0 0;width:100%;height:calc(100dvh - 40px);margin:0;border-radius:24px 24px 0 0}
iframe{height:calc(100% - 14px)}
.bar{display:block;height:14px;padding-top:8px;box-sizing:border-box;touch-action:none}
.bar::before{content:"";display:block;width:40px;height:4px;margin:auto;border-radius:2px;background:#c9c9c9}
.grip{display:block;position:absolute;top:0;left:56px;right:72px;height:78px;touch-action:none}
@keyframes up{from{transform:translateY(100%)}}}
@media (prefers-reduced-motion:reduce){dialog[open]{animation:none}}`;
  /** How far down the finger lets go for the window to close, in px; or a quick flick. */
  const FAR = 72;
  const still = matchMedia("(prefers-reduced-motion:reduce)");
  let dialog, frame, giveUp, kept, leaving;
  let down = 0;

  function build() {
    const host = document.createElement("div");
    const root = host.attachShadow({ mode: "open" });
    // the strip, and a clear layer over the barber's name between «back» and the cross: both are pulled down
    root.innerHTML = `<style>${CSS}</style><dialog><div class="bar"></div><div class="grip"></div></dialog>`;
    document.body.append(host);
    dialog = root.querySelector("dialog");
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
    for (const el of root.querySelectorAll(".bar,.grip")) pullable(el);
  }
  function pullable(el) {
    let at = null;
    const end = (e) => {
      if (!at || e.pointerId !== at.id) return;
      const fast = down > 28 && down / Math.max(1, e.timeStamp - at.t) > 0.35;
      at = null;
      if (e.type === "pointerup" && (down > FAR || fast)) return close();
      if (down) dialog.animate([{ transform: `translateY(${down}px)` }, { transform: "none" }], { duration: 160, easing: "ease-out" });
      down = 0;
      dialog.style.transform = "";
    };
    el.addEventListener("pointerdown", (e) => {
      if (at || leaving || e.button) return;
      at = { id: e.pointerId, y: e.clientY, t: e.timeStamp };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!at || e.pointerId !== at.id) return;
      down = Math.max(0, e.clientY - at.y);
      dialog.style.transform = down ? `translateY(${down}px)` : "";
    });
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  function open(link, path) {
    if (leaving) return;
    if (!dialog) build();
    const lang = path[2];
    frame = document.createElement("iframe");
    frame.title = NAME[lang];
    // the code from the SMS typed in by the phone (Android), and the visit's page in a tab of its own
    frame.allow = "otp-credentials";
    frame.src = `${home}${path[1] || ""}/${lang}/window${link.search}`;
    dialog.append(frame);
    dialog.setAttribute("aria-label", NAME[lang]);
    dialog.showModal();
    kept = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    history.pushState({ rempireBooking: 1 }, ""); // the phone's Back closes the window, not the page
    giveUp = setTimeout(() => location.assign(link.href), 8000);
  }
  function hide() {
    clearTimeout(giveUp);
    if (!dialog || !dialog.open || leaving) return;
    leaving = true;
    const gone = () => {
      if (!leaving) return;
      leaving = false;
      dialog.close();
      frame.remove();
      frame = null;
      down = 0;
      dialog.style.transform = "";
      document.documentElement.style.overflow = kept;
    };
    if (still.matches) return gone();
    const phone = matchMedia("(max-width:640px)").matches;
    dialog.animate([{ transform: `translateY(${down}px)`, opacity: 1 }, phone ? { transform: "translateY(100%)", opacity: 1 } : { transform: "translateY(16px)", opacity: 0 }], { duration: 180, easing: "ease-in", fill: "forwards" }).finished.then((a) => { gone(); a.cancel(); }, gone);
    setTimeout(gone, 500);
  }
  function close() {
    const ours = history.state && history.state.rempireBooking;
    hide();
    if (ours) history.back();
  }

  addEventListener("popstate", hide);
  addEventListener("message", (e) => {
    if (e.origin !== home || !frame || e.source !== frame.contentWindow) return;
    if (e.data && e.data.rempireBooking === "ready") clearTimeout(giveUp);
    if (e.data && e.data.rempireBooking === "close") close();
  });
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    const link = new URL(a.href, location.href);
    const path = link.origin === home && /^(\/[a-z0-9-]+)?\/(ru|et|en)\/?$/.exec(link.pathname);
    if (!path) return;
    e.preventDefault();
    open(link, path);
  });
})();
