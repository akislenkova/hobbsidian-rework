import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { oauthProvider } from "@better-auth/oauth-provider";
import { jwt } from "better-auth/plugins/jwt";
import { passkey } from "@better-auth/passkey";
import { getDb } from "@/db";
import * as authSchema from "@/db/auth-schema";

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const rpID = new URL(appUrl).hostname;

export const auth = betterAuth({
  baseURL: appUrl,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(getDb(), {
    provider: "pg",
    schema: authSchema,
  }),
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
  },
  rateLimit: {
    // Explicitly on regardless of NODE_ENV (Better Auth otherwise only
    // enables this in production) — the app's Docker deployment always
    // runs in production mode anyway, but this removes any dependence on
    // that being true.
    enabled: true,
    window: 60,
    max: 60,
    customRules: {
      // Password auth is the main brute-force surface here.
      "/sign-in/email": { window: 60, max: 5 },
      "/sign-up/email": { window: 60, max: 10 },
      // WebAuthn ceremonies are naturally self-limiting (need a matching
      // challenge), but keep a floor on options-generation spam.
      "/passkey/generate-authenticate-options": { window: 60, max: 20 },
    },
  },
  user: {
    additionalFields: {
      firstName: { type: "string", required: true },
      lastName: { type: "string", required: true },
    },
  },
  plugins: [
    // Required by the oauth-provider plugin below: access tokens issued to
    // MCP clients are signed JWTs, verified by mcpHandler's verifyAccessToken.
    // `issuer` is pinned to the bare origin (default would be origin+basePath,
    // i.e. ".../api/auth") because the OAuth discovery document is mounted at
    // the origin root (see src/app/.well-known/oauth-authorization-server) —
    // a spec-compliant client resolves an issuer's metadata from the issuer
    // string itself, so the two must match exactly or discovery breaks.
    jwt({ jwt: { issuer: appUrl } }),
    passkey({
      rpID,
      rpName: "Hobbsidian",
      origin: appUrl,
    }),
    // Turns this app into an OAuth 2.1 authorization server so MCP clients
    // (claude.ai, Cursor) can obtain scoped access tokens via dynamic client
    // registration + PKCE. See src/app/api/mcp for the resource server side
    // (built with this plugin's exported `mcpHandler`).
    oauthProvider({
      loginPage: "/sign-in",
      consentPage: "/oauth/consent",
      allowDynamicClientRegistration: true,
      // MCP clients (claude.ai, Cursor) self-register with no prior
      // credentials at all — this is the standard, expected shape of MCP's
      // dynamic client registration flow, not a security downgrade: the
      // resulting client can still only obtain tokens by having a human
      // complete the login+consent screen, same as any other OAuth client.
      allowUnauthenticatedClientRegistration: true,
      validAudiences: [appUrl, `${appUrl}/api/mcp`],
      silenceWarnings: {
        // We mounted this ourselves at src/app/.well-known/oauth-authorization-server.
        oauthAuthServerConfig: true,
        // Deliberately not exposing full OIDC discovery — this app is an
        // OAuth 2.1 authorization server scoped to protecting /api/mcp, not
        // a general-purpose identity provider for third parties.
        openidConfig: true,
      },
    }),
    // Must be last so Server Actions get auth cookies set correctly.
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
