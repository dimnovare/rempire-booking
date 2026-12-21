/**
 * The salon's Instagram as a chat: where a client with a question writes.
 *
 * 21.12.2026 (Dim): the letters and the visit page showed an e-mail,
 * info@rempire.me, that does not exist (migration 050, copied from Altegio's
 * letters; the domain is not registered). In its place a link that opens a
 * chat with the salon's Instagram, where someone answers.
 *
 * locations.instagram holds what Renat typed in «Настройки → Контакты»: a
 * profile address (https://www.instagram.com/rempire.official/), «@name» or
 * the bare name. ig.me/m/<name> is Instagram's own short link to a chat with
 * that account: the Instagram app opens on the chat, a browser on the
 * account's page with «Message».
 */

/** Addresses on instagram.com that are not an account. */
const NOT_ACCOUNTS = new Set(["p", "reel", "reels", "tv", "explore", "stories", "accounts", "direct", "about", "legal", "developer", "m"]);

/** Instagram's rule: letters, digits, «.» and «_», up to 30. */
const NAME = /^[A-Za-z0-9._]{1,30}$/;

/** The account name in an Instagram address, «@name» or a bare name; '' when there is none. */
export function instagramHandle(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) return "";
  const url = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am|ig\.me(?:\/m)?)\/([^/?#\s]+)\/?(?:[?#].*)?$/i.exec(s);
  const name = url ? url[1] : s.replace(/^@/, "");
  if (!NAME.test(name) || /^\.+$/.test(name) || NOT_ACCOUNTS.has(name.toLowerCase())) return "";
  return name;
}

/** The link that opens a chat with the salon's Instagram, or '' when no account is set. */
export function instagramChat(raw: string | null | undefined): string {
  const name = instagramHandle(raw);
  return name ? `https://ig.me/m/${name}` : "";
}
