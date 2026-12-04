/**
 * cloud-files.ts - Activity attachments (linked submission/contract/form files and pièces
 * justificatives folders) in Supabase Storage, so every team member can open them — a local
 * File System Access handle only works on the computer that created it.
 *
 * Active when cloud mode is on AND VITE_SUPABASE_URL is set. Supabase accepts the Firebase ID
 * token directly (third-party auth, see DEPLOIEMENT.md); storage policies restrict the bucket to
 * the team's allow-listed accounts.
 *
 * Rather than rewriting the file-links/supporting-docs UI, this hands those modules objects that
 * mimic the subset of FileSystemFileHandle / FileSystemDirectoryHandle they actually use
 * (getFile, createWritable, values, getFileHandle, query/requestPermission), backed by storage:
 *   file-links/{linkId}/{fileName}
 *   supporting-docs/{linkId}/{folderName}/...
 */
import { createClient } from "@supabase/supabase-js";
import { CLOUD_ENABLED, auth } from "./cloud.ts";

const env = (import.meta as any).env ?? {};
const BUCKET = "attachments";
// Supabase never stores empty folders; this marker keeps a freshly linked empty folder listable
// (same name the Supabase dashboard itself uses).
const FOLDER_MARKER = ".emptyFolderPlaceholder";

const supabase =
  CLOUD_ENABLED && env.VITE_SUPABASE_URL
    ? createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
        accessToken: async () => (await auth?.currentUser?.getIdToken()) ?? null
      })
    : null;
export const CLOUD_FILES_ENABLED = Boolean(supabase);
const bucket = () => supabase!.storage.from(BUCKET);

// Supabase object keys only accept a restricted ASCII set (no accents, no "%", no "~"), while
// French file names routinely have accents. Each path segment is percent-encoded, with "!" standing
// in for "%" (and literal "!"/"~" encoded first so decoding stays unambiguous).
export function encodeKeySegment(name: string): string {
  return encodeURIComponent(name)
    .replace(/[!~]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase())
    .replace(/%/g, "!");
}
export function decodeKeySegment(segment: string): string {
  return decodeURIComponent(segment.replace(/!/g, "%"));
}

const granted = async () => "granted";

async function upload(path: string, body: Blob) {
  const { error } = await bucket().upload(path, body, { upsert: true, contentType: body.type || undefined });
  if (error) throw error;
}

async function list(prefix: string) {
  const { data, error } = await bucket().list(prefix, { limit: 1000 });
  if (error) throw error;
  return data;
}

function cloudFileHandle(path: string, name: string) {
  return {
    kind: "file",
    name,
    queryPermission: granted,
    requestPermission: granted,
    async getFile(): Promise<File> {
      const { data, error } = await bucket().download(path);
      if (error) throw error;
      return new File([data], name, { type: data.type });
    },
    async createWritable() {
      const parts: BlobPart[] = [];
      return {
        write: async (chunk: BlobPart) => void parts.push(chunk),
        close: () => upload(path, new Blob(parts))
      };
    }
  };
}

function cloudDirHandle(prefix: string, name: string): any {
  return {
    kind: "directory",
    name,
    queryPermission: granted,
    requestPermission: granted,
    async *values() {
      for (const item of await list(prefix)) {
        if (item.name === FOLDER_MARKER) continue;
        const childName = decodeKeySegment(item.name);
        const childPath = `${prefix}/${item.name}`;
        // Storage "folders" come back with a null id.
        yield item.id === null ? cloudDirHandle(childPath, childName) : cloudFileHandle(childPath, childName);
      }
    },
    getFileHandle: async (fileName: string) => cloudFileHandle(`${prefix}/${encodeKeySegment(fileName)}`, fileName)
  };
}

// ---------- file-links ----------

/** Uploads the file behind a local handle (just picked or just generated) under this link id. */
export async function cloudSetFileLink(linkId: string, record: { handle: any; name: string }) {
  await upload(`file-links/${linkId}/${encodeKeySegment(record.name)}`, await record.handle.getFile());
}

export async function cloudGetFileLink(linkId: string): Promise<{ handle: any; name: string } | null> {
  const [item] = await list(`file-links/${linkId}`);
  if (!item) return null;
  const name = decodeKeySegment(item.name);
  return { name, handle: cloudFileHandle(`file-links/${linkId}/${item.name}`, name) };
}

// ---------- supporting-docs ----------

async function uploadDirectory(localDir: any, prefix: string): Promise<void> {
  await upload(`${prefix}/${FOLDER_MARKER}`, new Blob([]));
  for await (const child of localDir.values()) {
    const childPath = `${prefix}/${encodeKeySegment(child.name)}`;
    if (child.kind === "directory") await uploadDirectory(child, childPath);
    else await upload(childPath, await child.getFile());
  }
}

/** Copies a locally picked folder (recursively) to storage under this link id. */
export async function cloudSetSupportingDocsFolder(linkId: string, record: { handle: any; name: string }) {
  await uploadDirectory(record.handle, `supporting-docs/${linkId}/${encodeKeySegment(record.name)}`);
}

export async function cloudGetSupportingDocsFolder(linkId: string): Promise<{ handle: any; name: string } | null> {
  const [item] = await list(`supporting-docs/${linkId}`);
  if (!item) return null;
  const name = decodeKeySegment(item.name);
  return { name, handle: cloudDirHandle(`supporting-docs/${linkId}/${item.name}`, name) };
}
