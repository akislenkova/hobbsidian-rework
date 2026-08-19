import { mcpHandler } from "@better-auth/oauth-provider";
import { z } from "zod";
import { getDb } from "@/db";
import { checkReadAccess, recordAudit } from "@/lib/vault/acl";
import { listAccessibleFilesForUser } from "@/lib/vault/queries";
import { vaultFile } from "@/db/schema";
import { readVaultFile } from "@/lib/vault/storage";
import { eq } from "drizzle-orm";

const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const resource = `${appUrl}/api/mcp`;
// Must match the `jwt.issuer` override in src/lib/auth.ts exactly — see the
// comment there for why it's pinned to the bare origin.
const issuer = appUrl;

/**
 * This endpoint authenticates via OAuth 2.1 bearer token (see the
 * oauth-provider plugin in src/lib/auth.ts), which identifies the *human*
 * who authorized the connecting MCP client (claude.ai, Cursor) — the
 * token's `sub` claim is that user's id. Access here is therefore what that
 * human can read: owned vaults plus per-file ACL grants to their user id
 * (same principal as browsing the site yourself for reads).
 *
 * This is deliberately a different mechanism from the DID-based `agent`
 * principal type in the ACL system (see src/lib/vault/acl.ts). That path is
 * for granting a *specific, narrower* grant to a third-party AI agent's own
 * passkey-bound cryptographic identity — an OAuth bearer token authenticated
 * as a human can't be attributed to a DID, since it was never a WebAuthn
 * assertion in the first place. Both are legitimate, but they answer
 * different questions ("what can my own assistant read" vs. "what can this
 * other agent read"), so they aren't unified here.
 */

const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

const toolsCallParamsSchema = z.object({
  name: z.string(),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

function rpcResult(id: string | number | null | undefined, result: unknown) {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, result });
}

function rpcError(id: string | number | null | undefined, code: number, message: string) {
  return Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, { status: 200 });
}

const TOOLS = [
  {
    name: "list_files",
    description:
      "List markdown files you can read: vaults you own plus files shared with you via ACL. Each row is {id, path, access, department} where access is \"owner\" or \"shared\" and department is optional Hermes-aligned metadata (engineering|operations|sales|legal|null).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_file",
    description: "Read a markdown file's content by its file id (from list_files). ACL-enforced.",
    inputSchema: {
      type: "object",
      properties: { fileId: { type: "string", format: "uuid" } },
      required: ["fileId"],
      additionalProperties: false,
    },
  },
] as const;

async function handleToolsCall(userId: string, name: string, args: Record<string, unknown> | undefined) {
  if (name === "list_files") {
    const files = await listAccessibleFilesForUser(userId);
    const rows = files.map((f) => ({
      id: f.id,
      path: f.path,
      access: f.access,
      department: f.department,
    }));
    return { content: [{ type: "text", text: JSON.stringify(rows) }] };
  }

  if (name === "read_file") {
    const fileId = z.string().uuid().parse(args?.fileId);
    const principal = { type: "user" as const, userId };
    const access = await checkReadAccess(fileId, principal);
    if (!access.exists) {
      await recordAudit({
        actor: principal,
        action: "read",
        allowed: false,
        metadata: { via: "mcp", requestedFileId: fileId },
      });
      return { content: [{ type: "text", text: "File not found." }], isError: true };
    }
    await recordAudit({ fileId, actor: principal, action: "read", allowed: access.allowed, metadata: { via: "mcp" } });
    if (!access.allowed) {
      return { content: [{ type: "text", text: "Access denied." }], isError: true };
    }
    const db = getDb();
    const [file] = await db.select().from(vaultFile).where(eq(vaultFile.id, fileId)).limit(1);
    if (!file) return { content: [{ type: "text", text: "File not found." }], isError: true };
    const content = await readVaultFile(file.storageKey);
    return { content: [{ type: "text", text: content }] };
  }

  return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
}

const handler = mcpHandler(
  {
    verifyOptions: { audience: resource, issuer },
    jwksUrl: `${appUrl}/api/auth/jwks`,
  },
  async (req, jwt) => {
    const userId = typeof jwt.sub === "string" ? jwt.sub : undefined;
    if (!userId) return Response.json({ error: "invalid token: missing sub" }, { status: 401 });

    const body: unknown = await req.json().catch(() => null);
    const parsed = jsonRpcRequestSchema.safeParse(body);
    if (!parsed.success) return rpcError(null, -32600, "Invalid JSON-RPC request");
    const { id, method, params } = parsed.data;

    // mcpHandler's own try/catch only covers token verification (it awaits
    // verifyAccessToken before calling this function, but doesn't await
    // *this* function's returned promise) — an uncaught throw in here would
    // otherwise become a raw 500 instead of a well-formed JSON-RPC error, so
    // every method branch is wrapped here instead.
    try {
      switch (method) {
        case "initialize":
          return rpcResult(id, {
            protocolVersion: "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "hobbsidian", version: "0.1.0" },
          });
        case "notifications/initialized":
          return new Response(null, { status: 202 });
        case "tools/list":
          return rpcResult(id, { tools: TOOLS });
        case "tools/call": {
          const callParams = toolsCallParamsSchema.safeParse(params);
          if (!callParams.success) return rpcError(id, -32602, "Invalid params");
          const result = await handleToolsCall(userId, callParams.data.name, callParams.data.arguments);
          return rpcResult(id, result);
        }
        default:
          return rpcError(id, -32601, `Method not found: ${method}`);
      }
    } catch {
      // Deliberately generic — never forward raw error messages (which can
      // include DB details) to an MCP client.
      return rpcError(id, -32603, "Internal error");
    }
  },
);

export const POST = handler;
