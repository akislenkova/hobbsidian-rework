import type { NextConfig } from "next";

// `script-src` includes 'unsafe-inline' even in production. This is not an
// oversight: Next.js App Router injects inline <script> tags on every page
// for RSC-streaming/hydration bootstrap data (the `self.__next_f.push(...)`
// payloads) — a strict `script-src 'self'` with no 'unsafe-inline' silently
// blocks those, which breaks hydration app-wide (React event handlers never
// attach, so every form silently does nothing on submit). Confirmed this
// exact failure by testing the real production build end-to-end: sign-up
// stopped submitting entirely with no console error, only traceable via
// server logs showing zero incoming requests.
//
// The documented fix is a per-request nonce threaded through proxy.ts and
// the root layout (see Next.js's CSP guide), but that requires forcing
// every page — including the currently-static /sign-in, /sign-up,
// /oauth/consent — into dynamic rendering, which is a real cost for a
// small self-hosted app. `'unsafe-inline'` for script-src is what Next.js's
// own docs present as the standard non-nonce approach. The rest of the
// policy still does real work: no external script/style origins, no
// framing (frame-ancestors + X-Frame-Options), no plugins (object-src),
// restricted form targets and base URI.
const contentSecurityPolicy = [
  "default-src 'self'",
  process.env.NODE_ENV === "production" ? "script-src 'self' 'unsafe-inline'" : "script-src 'self' 'unsafe-eval' 'unsafe-inline'",
  // Shiki (via streamdown's syntax highlighting) emits inline `style`
  // attributes on code tokens, hence 'unsafe-inline' here too.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  process.env.NODE_ENV === "production" ? "connect-src 'self'" : "connect-src 'self' ws:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    // publickey-credentials-{get,create} must stay enabled for self — that's
    // the WebAuthn/passkey API this app depends on for sign-in and registration.
    value: "camera=(), microphone=(), geolocation=(), publickey-credentials-get=(self), publickey-credentials-create=(self)",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
