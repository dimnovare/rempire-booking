import type { MetadataRoute } from "next";
import { indexingAllowed, PREVIEW_BOTS } from "@/lib/indexing";

export default function robots(): MetadataRoute.Robots {
  if (!indexingAllowed()) {
    return {
      rules: [
        { userAgent: "*", disallow: "/" },
        { userAgent: PREVIEW_BOTS, allow: "/" },
      ],
    };
  }
  // the admin, the barber app, the API and the SMS change links stay out even on rempire.ee;
  // the link-preview pictures live under the API, and Facebook and X skip what is closed here
  return { rules: { userAgent: "*", allow: ["/", "/api/og/"], disallow: ["/admin", "/b", "/api/", "/v/"] } };
}
