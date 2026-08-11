import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile, unlink } from "node:fs/promises";
import path from "node:path";

function storageRoot(): string {
  const dir = process.env.VAULT_STORAGE_DIR;
  if (!dir) throw new Error("VAULT_STORAGE_DIR is not set");
  return path.resolve(dir);
}

/**
 * storageKey is always a server-generated UUID (see writeVaultFile), never
 * derived from user input — this is what keeps path traversal impossible
 * even though vault_file.path is a user-controlled logical name.
 */
function resolveStoragePath(storageKey: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.md$/i.test(storageKey)) {
    throw new Error("Invalid storage key");
  }
  return path.join(storageRoot(), storageKey);
}

export async function writeVaultFile(content: string): Promise<{ storageKey: string; sizeBytes: number }> {
  await mkdir(storageRoot(), { recursive: true });
  const storageKey = `${randomUUID()}.md`;
  const bytes = Buffer.from(content, "utf-8");
  await writeFile(resolveStoragePath(storageKey), bytes, { mode: 0o600 });
  return { storageKey, sizeBytes: bytes.byteLength };
}

export async function readVaultFile(storageKey: string): Promise<string> {
  return readFile(resolveStoragePath(storageKey), "utf-8");
}

export async function deleteVaultFile(storageKey: string): Promise<void> {
  await unlink(resolveStoragePath(storageKey)).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}
