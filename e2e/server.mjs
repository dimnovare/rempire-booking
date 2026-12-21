/**
 * The e2e server (playwright.config.ts starts it): `next dev`, or `next
 * start` with E2E_PROD=yes, on an in-memory database with the demo data and
 * the demo logins at example.test. Letters and SMS are only printed. Its
 * output goes to e2e/.out/server.log, where e2e/helpers.ts reads the login
 * codes; nothing in it is real.
 */
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const out = path.join(here, ".out");
mkdirSync(out, { recursive: true });
rmSync(path.join(out, "auth"), { recursive: true, force: true });
const log = createWriteStream(path.join(out, "server.log"), { flags: "w" });

const port = process.env.E2E_PORT || "3420";
const prod = process.env.E2E_PROD === "yes";
const next = path.join(root, "node_modules", "next", "dist", "bin", "next");
// E2E_VAPID=yes: a key pair made here and now and kept nowhere, so the
// pages that offer notifications can be looked at (e2e/app.spec.ts). No test
// subscribes a phone with it, so nothing is ever sent.
const vapid = process.env.E2E_VAPID === "yes" ? (await import("web-push")).default.generateVAPIDKeys() : null;
// E2E_SPLIT=yes: the two addresses (docs/launch.md B3) on this one server, for
// e2e/hosts.spec.ts: 127.0.0.1 is the client address, localhost (where
// e2e/auth.setup.ts logs in) the staff one. Otherwise one address, as on
// staging today: a STAFF_URL in a local .env file never splits a run.
const splitRun = process.env.E2E_SPLIT === "yes";
// E2E_SITE_URL=<REMPIRE's booking address> (e2e/new-business.spec.ts with E2E_SCREENS=yes): split as on
// the live site, so the admin builds every client link on that address, as it will there; localhost (where
// e2e/auth.setup.ts logs in) is the staff address, 127.0.0.1 serves the client pages as any other host does.
// Nothing is ever asked of that address: the spec opens the same paths on 127.0.0.1.
const siteUrl = process.env.E2E_SITE_URL || "";
const split = splitRun
  ? { SITE_URL: `http://127.0.0.1:${port}`, STAFF_URL: `http://localhost:${port}` }
  : siteUrl
    ? { SITE_URL: siteUrl, STAFF_URL: `http://localhost:${port}` }
    : { STAFF_URL: "" };
// Self-hosted, Next takes http://<--hostname, else localhost>:<port> as every
// request's own address and turns a redirect to that origin into a relative
// one, so a redirect from 127.0.0.1 to localhost would stay on 127.0.0.1
// (on Vercel the two hosts are real and this never happens). "::" binds
// what the default binds, every address, and is neither test host.
const hostArgs = splitRun || siteUrl ? ["--hostname", "::"] : [];

const env = {
  ...process.env,
  DB_DRIVER: "pglite",
  SEED_DEMO: "yes",
  DEMO_LOGINS: "yes",
  // free times and fixed data: never staging's generated visits (tools/seed-demo.mjs)
  SEED_BUSY: "",
  EMAIL_TRANSPORT: "console",
  SMS_TRANSPORT: "console",
  // a run logs in by code a few dozen times, both phones and retries: the install's 30 letters a day
  // (src/lib/auth/login.ts) are for Resend's plan, which a printed letter never touches
  LOGIN_CODE_DAILY_CAP: "1000",
  // Blank on purpose: `next dev` also reads .env.development.local, and a
  // key set there would win over EMAIL_TRANSPORT=console (src/lib/email.ts)
  // or call the live shop. Next never fills a variable that is already set,
  // even to "", so these stay off whatever the local files hold.
  RESEND_API_KEY: "",
  EMAIL_FROM: "",
  RESEND_WEBHOOK_SECRET: "",
  TEST_MAIL_TO: "",
  MAIL_TEST_TO: "",
  MESSAGGIO_LOGIN: "",
  MESSAGGIO_SENDER: "",
  SMS_TEST_TO: "",
  // never a deployed site: the booking code is printed to the log, where the specs read it (src/lib/sms.ts,
  // deployed). E2E_SERVER says so outright: a production build (E2E_PROD) counts as deployed without it.
  // Never set it anywhere else.
  VERCEL_ENV: "",
  // and never Vercel: VERCEL=1 (which `vercel env pull` writes into .env.local) puts this machine's own
  // address under the limits per address (src/lib/address-hash.ts, limitExempt), and the specs book far more
  VERCEL: "",
  E2E_SERVER: "yes",
  // the console's stand-ins for SMS that fails (src/lib/sms.ts): a provider that is down for the first two
  // numbers, one that refuses the next two (e2e/booking-code.spec.ts, one of each a phone)
  SMS_CONSOLE_DOWN_TO: "+37255550531,+37255550533",
  SMS_CONSOLE_REFUSE_TO: "+37255550532,+37255550534",
  // WhatsApp (src/lib/whatsapp.ts): never Meta from here. Without the four (token, number id, secret, verify
  // token) nothing goes by WhatsApp, so every other number is SMS only, as before; blank so a local .env file
  // never fills them. The console's stand-in: the numbers in WHATSAPP_CONSOLE_TO go WhatsApp first, printed
  // to the log with their wamid, and e2e/whatsapp.spec.ts posts their statuses to the webhook signed with this
  // test-only secret (E2E_WHATSAPP_SECRET in e2e/env.ts, the same words). The code's wait is 25 s here, not
  // 60: past «Не пришло? Отправить SMS» (20 s on the page), short enough for a spec to sit through.
  WHATSAPP_TOKEN: "",
  WHATSAPP_PHONE_NUMBER_ID: "",
  WHATSAPP_VERIFY_TOKEN: "",
  WHATSAPP_GRAPH_VERSION: "",
  WHATSAPP_APP_SECRET: "e2e-only-whatsapp-app-secret-not-real",
  WHATSAPP_TEMPLATE_CODE: "e2e_code",
  WHATSAPP_TEMPLATE_REMINDER: "e2e_reminder",
  WHATSAPP_WAIT_CODE_SEC: "25",
  WHATSAPP_WAIT_REMINDER_SEC: "",
  WHATSAPP_CONSOLE_TO: "+37255550541,+37255550542,+37255550543,+37255550544,+37255550545,+37255550546,+37255550547,+37255550548",
  SHOP_API_URL: "",
  SHOP_API_SECRET: "",
  SHOP_API_READ_SECRET: "",
  SHOP_API_WRITE_SECRET: "",
  SHOP_SALES: "",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
  CRON_SECRET: "",
  // «Найти» in «Контакты» answers from src/lib/geocode.ts itself: the e2e server never calls OpenStreetMap's geocoder
  GEOCODER: "fake",
  // no push keys: the e2e server must never call a push service
  VAPID_PUBLIC_KEY: vapid?.publicKey ?? "",
  VAPID_PRIVATE_KEY: vapid?.privateKey ?? "",
  VAPID_SUBJECT: "",
  DATABASE_URL: "",
  ...split,
  NEXT_TELEMETRY_DISABLED: "1",
  // `next start` refuses some local conveniences without it; staging rules stay on
  ...(prod ? { NODE_ENV: "production" } : {}),
};

const child = spawn(process.execPath, [next, prod ? "start" : "dev", "--port", port, ...hostArgs], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
if (prod) httpsFront();
child.stdout.pipe(log);
child.stderr.pipe(log);
child.stderr.pipe(process.stderr);
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("exit", stop);
child.on("exit", (code) => process.exit(code ?? 0));

/**
 * E2E_PROD=yes: an https front on E2E_HTTPS_PORT (E2E_PORT + 1) as well,
 * for the iPhone (playwright.config.ts). In production the login cookie is
 * __Host- (Secure), and WebKit keeps no Secure cookie over plain http, not
 * even on localhost. It passes every request on to `next start` as it came,
 * Host included (the server actions compare it with Origin), and says
 * https. The certificate is made here and now by openssl, for this machine's
 * names only, kept in e2e/.out and nowhere else; the iPhone project accepts
 * it (ignoreHTTPSErrors). Android stays on plain http, as before.
 */
function httpsFront() {
  const httpsPort = Number(process.env.E2E_HTTPS_PORT) || Number(port) + 1;
  const dir = path.join(out, "tls");
  mkdirSync(dir, { recursive: true });
  const keyFile = path.join(dir, "key.pem");
  const certFile = path.join(dir, "cert.pem");
  const made = spawnSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyFile, "-out", certFile, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  if (made.error || made.status !== 0) {
    console.error(`E2E_PROD=yes needs openssl on PATH (Git for Windows has one) for the iPhone's https front: ${made.error?.message ?? made.stderr}`);
    process.exit(1);
  }
  const front = https.createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile) }, (req, res) => {
    const up = http.request(
      {
        host: "127.0.0.1",
        port: Number(port),
        method: req.method,
        path: req.url,
        headers: { ...req.headers, "x-forwarded-proto": "https", "x-forwarded-port": String(httpsPort) },
      },
      (answer) => {
        const headers = { ...answer.headers };
        delete headers.connection;
        delete headers["keep-alive"];
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
        answer.pipe(res);
      },
    );
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on("aborted", () => up.destroy());
    req.pipe(up);
  });
  front.on("error", (err) => {
    console.error(`the https front on ${httpsPort} did not start: ${err.message}`);
    process.exit(1);
  });
  front.listen(httpsPort, () => log.write(`https front on ${httpsPort} -> ${port}\n`));
  process.on("exit", () => front.close());
}
