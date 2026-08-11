import { oauthProviderAuthServerMetadata } from "@better-auth/oauth-provider";
import { auth } from "@/lib/auth";

// MCP clients (claude.ai, Cursor) discover the OAuth 2.1 authorization
// server at the origin root per RFC 8414, not nested under Better Auth's
// `/api/auth` basePath — this re-exposes the same metadata there.
export const GET = oauthProviderAuthServerMetadata(auth);
