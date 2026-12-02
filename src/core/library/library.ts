/**
 * Process library: data format, backup file and merge rules. Storage itself
 * lives in the UI layer (IndexedDB); this part is pure so it can be tested.
 */

/** Process profile for the process document, and its release. */
export interface ProcessMeta {
  purpose: string;
  scope: string;
  owner: string;
  release?: ProcessRelease;
}

export interface ProcessRelease {
  /** 1, 2, 3 … */
  version: number;
  /** ISO date-time */
  date: string;
  by: string;
  /** hash of the diagram that was released — any later change shows */
  hash: string;
}

export const emptyMeta = (): ProcessMeta => ({ purpose: "", scope: "", owner: "" });

/** Short, stable hash of a text (FNV-1a), to recognise an unchanged diagram. */
export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export interface StoredProcess {
  id: string;
  name: string;
  /** BPMN 2.0 XML incl. diagram */
  xml: string;
  /** text the process was generated from (AI input field) */
  sourceText: string;
  /** AI review incl. open questions, as JSON-safe data */
  review?: unknown;
  /** purpose, scope, owner and release (process document) */
  meta?: ProcessMeta;
  /** folder in the library; none = top level */
  folderId?: string;
  createdAt: string;
  updatedAt: string;
}

/** A folder in the library (folders can contain folders). */
export interface StoredFolder {
  id: string;
  name: string;
  /** none = top level */
  parentId?: string;
  createdAt: string;
  updatedAt: string;
}

/** A saved version of a process (created by "In Bibliothek speichern"). */
export interface StoredVersion {
  id: string;
  processId: string;
  /** 1, 2, 3 … per process */
  number: number;
  createdAt: string;
  /** process name at that time */
  name: string;
  xml: string;
}

/** Versions kept per process; older ones are deleted. */
export const MAX_VERSIONS = 20;

export interface LibraryBackup {
  format: "flowcraft-library";
  version: 1;
  exportedAt: string;
  processes: StoredProcess[];
  /** optional (older backups have none) */
  versions?: StoredVersion[];
  /** optional (older backups have none) */
  folders?: StoredFolder[];
}

export function makeBackup(processes: StoredProcess[], now = new Date(), versions: StoredVersion[] = [], folders: StoredFolder[] = []): LibraryBackup {
  return { format: "flowcraft-library", version: 1, exportedAt: now.toISOString(), processes, versions, folders };
}

/** Folders in a backup file (validated; references to missing parents become top level). */
export function parseBackupFolders(text: string): StoredFolder[] {
  const b = JSON.parse(text) as Partial<LibraryBackup>;
  const str = (v: unknown) => typeof v === "string";
  const list = (Array.isArray(b.folders) ? b.folders : []).filter((f): f is StoredFolder => !!f && str(f.id) && str(f.name) && str(f.updatedAt));
  const ids = new Set(list.map((f) => f.id));
  return list.map((f) => ({ ...f, createdAt: str(f.createdAt) ? f.createdAt : f.updatedAt, parentId: f.parentId && ids.has(f.parentId) && f.parentId !== f.id ? f.parentId : undefined }));
}

/** Folders of a backup merged into the library: same id keeps the newer one. */
export function mergeFolders(existing: StoredFolder[], incoming: StoredFolder[]): StoredFolder[] {
  const byId = new Map(existing.map((f) => [f.id, f]));
  return incoming.filter((f) => !byId.has(f.id) || f.updatedAt > byId.get(f.id)!.updatedAt);
}

// --- Folders ----------------------------------------------------------------

/** Path from the top level down to the folder (for the breadcrumb and "Verschieben nach"). */
export function folderPath(folders: StoredFolder[], id?: string): StoredFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: StoredFolder[] = [];
  const seen = new Set<string>();
  for (let f = id ? byId.get(id) : undefined; f && !seen.has(f.id); f = f.parentId ? byId.get(f.parentId) : undefined) {
    seen.add(f.id);
    path.unshift(f);
  }
  return path;
}

/** Sub-folders directly inside a folder (undefined = top level), sorted by name. */
export function childFolders(folders: StoredFolder[], parentId?: string): StoredFolder[] {
  const ids = new Set(folders.map((f) => f.id));
  // a parent that no longer exists counts as top level
  const parentOf = (f: StoredFolder) => (f.parentId && ids.has(f.parentId) ? f.parentId : undefined);
  return folders.filter((f) => parentOf(f) === parentId).sort((a, b) => a.name.localeCompare(b.name, "de"));
}

/** The folder and everything below it. */
export function folderSubtree(folders: StoredFolder[], id: string): Set<string> {
  const out = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) (out.add(f.id), (grew = true));
  }
  return out;
}

/** A folder may not move into itself or below itself. */
export function canMoveFolder(folders: StoredFolder[], id: string, target?: string): boolean {
  return !target || !folderSubtree(folders, id).has(target);
}

/** Processes in a folder or below it (for "3 Prozesse" and the delete question). */
export function countInFolder(folders: StoredFolder[], processes: StoredProcess[], id: string): { processes: number; folders: number } {
  const tree = folderSubtree(folders, id);
  return { processes: processes.filter((p) => p.folderId && tree.has(p.folderId)).length, folders: tree.size - 1 };
}

/**
 * Deleting a folder never deletes processes: its processes and sub-folders
 * move one level up. Returns what to write.
 */
export function deleteFolderPlan(folders: StoredFolder[], processes: StoredProcess[], id: string, now = new Date().toISOString()): { folders: StoredFolder[]; processes: StoredProcess[] } {
  const f = folders.find((x) => x.id === id);
  const parentId = f?.parentId;
  return {
    folders: folders.filter((x) => x.parentId === id).map((x) => ({ ...x, parentId, updatedAt: now })),
    processes: processes.filter((p) => p.folderId === id).map((p) => ({ ...p, folderId: parentId })),
  };
}

/** "Neuer Ordner", "Neuer Ordner 2", … not yet used next to it. */
export function uniqueFolderName(name: string, siblings: string[]): string {
  const base = name.trim() || "Neuer Ordner";
  const used = new Set(siblings.map((s) => s.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!used.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

export function newFolderId(): string {
  return `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** Versions in a backup file (validated; the file itself is checked by parseBackup). */
export function parseBackupVersions(text: string): StoredVersion[] {
  const b = JSON.parse(text) as Partial<LibraryBackup>;
  const str = (v: unknown) => typeof v === "string";
  return (Array.isArray(b.versions) ? b.versions : []).filter(
    (v): v is StoredVersion => !!v && str(v.id) && str(v.processId) && typeof v.number === "number" && str(v.xml) && str(v.createdAt),
  );
}

/** Which versions to delete so that at most `max` remain (oldest go first). */
export function versionsToPrune(versions: StoredVersion[], max = MAX_VERSIONS): string[] {
  return [...versions].sort((a, b) => b.number - a.number).slice(max).map((v) => v.id);
}

/** Validate a backup file; throws a German message for the user. */
export function parseBackup(text: string): StoredProcess[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Die Datei ist keine FlowCraft-Sicherung (kein gültiges JSON).");
  }
  const b = data as Partial<LibraryBackup>;
  if (b?.format !== "flowcraft-library" || !Array.isArray(b.processes)) throw new Error("Die Datei ist keine FlowCraft-Sicherung.");
  if (b.version !== 1) throw new Error(`Sicherungsversion ${String(b.version)} wird nicht unterstützt.`);
  const str = (v: unknown) => typeof v === "string";
  return b.processes.filter(
    (p): p is StoredProcess => !!p && str(p.id) && str(p.name) && str(p.xml) && p.xml.includes("definitions") && str(p.updatedAt),
  ).map((p) => ({ ...p, sourceText: str(p.sourceText) ? p.sourceText : "", createdAt: str(p.createdAt) ? p.createdAt : p.updatedAt }));
}

export interface MergeResult {
  /** records to write */
  write: StoredProcess[];
  added: number;
  updated: number;
  /** already present in the same or a newer version */
  skipped: number;
}

/** Restore a backup into the library: new ids are added, same id keeps the newer version. */
export function mergeBackup(existing: StoredProcess[], incoming: StoredProcess[]): MergeResult {
  const byId = new Map(existing.map((p) => [p.id, p]));
  const res: MergeResult = { write: [], added: 0, updated: 0, skipped: 0 };
  for (const p of incoming) {
    const cur = byId.get(p.id);
    if (!cur) res.added++;
    else if (p.updatedAt > cur.updatedAt) res.updated++;
    else {
      res.skipped++;
      continue;
    }
    res.write.push(p);
  }
  return res;
}

/** "Name", "Name (Kopie)", "Name (Kopie 2)", … not yet used in the library. */
export function copyName(name: string, taken: string[]): string {
  const base = name.replace(/ \(Kopie(?: \d+)?\)$/, "");
  const used = new Set(taken);
  if (!used.has(`${base} (Kopie)`)) return `${base} (Kopie)`;
  for (let i = 2; ; i++) if (!used.has(`${base} (Kopie ${i})`)) return `${base} (Kopie ${i})`;
}

export function newId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}
