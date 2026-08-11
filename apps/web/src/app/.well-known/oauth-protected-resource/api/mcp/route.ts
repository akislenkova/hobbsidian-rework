import { NextResponse } from "next/server";

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

// RFC 9728 protected-resource metadata for the /api/mcp resource. Path-
// suffixed (`/api/mcp`) to match the audience URL's pathname — this is the
// exact shape `mcpHandler`'s 401 WWW-Authenticate header points MCP clients
// (claude.ai, Cursor) at when a request is missing or has an invalid token.
export function GET() {
  return NextResponse.json({
    resource: `${appUrl}/api/mcp`,
    authorization_servers: [appUrl],
    bearer_methods_supported: ["header"],
    resource_name: "Hobbsidian vault",
  });
}
