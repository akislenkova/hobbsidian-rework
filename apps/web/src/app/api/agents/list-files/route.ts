import { listGrantedFilesForAgent } from "@/lib/vault/queries";
import { agentRequestSchema, authenticateAgentRequest, AgentAuthError } from "@/lib/agent-auth/verify-agent-request";
import { isRateLimited, clientIdentifier } from "@/lib/rate-limit";

/**
 * Lists files a DID-authenticated agent has been granted read access to
 * (never "all files that exist" — agents don't own vaults). Same
 * challenge+assertion-per-request model as read-file.
 */
export async function POST(request: Request) {
  if (isRateLimited(`agents:list-files:${clientIdentifier(request)}`, { windowMs: 60_000, max: 30 })) {
    return Response.json({ error: "Too many requests. Try again later." }, { status: 429 });
  }

  const body: unknown = await request.json().catch(() => null);
  const parsed = agentRequestSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Invalid request body" }, { status: 400 });
  const { did, assertion } = parsed.data;

  try {
    await authenticateAgentRequest(did, assertion);
  } catch (err) {
    if (err instanceof AgentAuthError) return Response.json({ error: err.message }, { status: err.status });
    throw err;
  }

  const files = await listGrantedFilesForAgent(did);
  return Response.json({ files });
}
