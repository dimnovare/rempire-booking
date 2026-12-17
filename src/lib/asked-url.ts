/**
 * The address a page was asked at (scheme and host), for links a server
 * page draws: another business's booking link starts there while no
 * neutral booking domain (PLATFORM_HOST) is set (src/lib/hosts.ts,
 * bookingOriginFor). Server only: it reads the request's headers.
 */
import { headers } from "next/headers";

export async function askedUrl(): Promise<URL | null> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host) return null;
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  try {
    return new URL(`${proto}://${host}`);
  } catch {
    return null;
  }
}
