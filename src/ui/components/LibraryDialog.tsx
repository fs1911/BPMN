import { useEffect, useRef, useState } from "react";
import { openImprovementCount, useEditor } from "@state/store";
import {
  StoredFolder,
  StoredProcess,
  canMoveFolder,
  childFolders,
  copyName,
  countInFolder,
  deleteFolderPlan,
  folderPath,
  makeBackup,
  mergeBackup,
  mergeFolders,
  newFolderId,
  newId,
  parseBackup,
  parseBackupFolders,
  parseBackupVersions,
  uniqueFolderName,
} from "@core/library/library";
import { deleteFolderRecord, deleteProcess, listAllVersions, listFolders, listProcesses, putFolders, putProcess, putProcesses, putVersions } from "@ui/library/db";
import { downloadBlob } from "@ui/export/pdf";

/** Process library: list, search, open, rename, duplicate, delete, backup/restore. */
type DragItem = { kind: "process" | "folder"; id: string };
const DRAG_TYPE = "application/x-flowcraft-item";
const ROOT_LABEL = "Bibliothek";

/** Process library: folders, list, search, open, rename, duplicate, move, delete, backup/restore. */
export function LibraryDialog() {
  const open = useEditor((s) => s.libraryOpen);
  const version = useEditor((s) => s.libraryVersion);
  const currentId = useEditor((s) => s.doc.id);
  const chosen = useEditor((s) => s.libraryFolderId);
  const [items, setItems] = useState<StoredProcess[]>([]);
  const [folders, setFolders] = useState<StoredFolder[]>([]);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ kind: "process" | "folder"; id: string; name: string }>();
  const [dropTarget, setDropTarget] = useState<string>();
  const [note, setNote] = useState<{ text: string; error?: boolean }>();
  const [diag, setDiag] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const store = useEditor.getState;

  useEffect(() => {
    if (!open) return;
    Promise.all([listProcesses(), listFolders()])
      .then(([ps, fs]) => {
        setItems(ps);
        setFolders(fs);
      })
      .catch((err: Error) => setNote({ text: err.message, error: true }));
  }, [open, version]);

  useEffect(() => {
    if (!open) return;
    // Facts for troubleshooting ("my processes are not saved"): storage mode and usage.
    void (async () => {
      const parts: string[] = [`Speicher: ${typeof indexedDB === "undefined" ? "nicht verfügbar" : "IndexedDB"}`];
      try {
        const persisted = await navigator.storage?.persisted?.();
        if (persisted !== undefined) parts.push(persisted ? "dauerhaft" : "nicht dauerhaft (Browser darf löschen)");
        const est = await navigator.storage?.estimate?.();
        if (est?.usage !== undefined) parts.push(`${Math.round(est.usage / 1024)} KB belegt`);
      } catch {
        /* not supported */
      }
      parts.push(location.host);
      setDiag(parts.join(" · "));
    })();
  }, [open, version]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!open) return null;
  const close = () => {
    setEditing(undefined);
    setNote(undefined);
    store().setLibraryOpen(false);
  };
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      setNote({ text: (err as Error).message, error: true });
    }
  };

  const folderIds = new Set(folders.map((f) => f.id));
  // the folder shown on the right; a deleted one falls back to the top level
  const here = chosen && folderIds.has(chosen) ? chosen : undefined;
  /** folder a process is in (a missing folder counts as top level) */
  const folderOfItem = (p: StoredProcess) => (p.folderId && folderIds.has(p.folderId) ? p.folderId : undefined);
  const pathText = (id?: string) => [ROOT_LABEL, ...folderPath(folders, id).map((f) => f.name)].join(" › ");
  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const shownFolders = searching ? folders.filter((f) => f.name.toLowerCase().includes(q)) : childFolders(folders, here);
  const shownItems = searching ? items.filter((p) => p.name.toLowerCase().includes(q)) : items.filter((p) => folderOfItem(p) === here);
  const choose = (id?: string) => {
    setQuery("");
    setEditing(undefined);
    store().setLibraryFolder(id);
  };

  const openOne = (id: string) =>
    run(async () => {
      await store().openProcess(id);
      close();
    });
  const rename = (p: StoredProcess, name: string) =>
    run(async () => {
      setEditing(undefined);
      if (!name.trim() || name.trim() === p.name) return;
      if (p.id === currentId) await store().renameCurrent(name);
      else await putProcess({ ...p, name: name.trim(), updatedAt: new Date().toISOString() });
      store().libraryChanged();
    });
  const duplicate = (p: StoredProcess) =>
    run(async () => {
      const now = new Date().toISOString();
      await putProcess({ ...p, id: newId(), name: copyName(p.name, items.map((i) => i.name)), createdAt: now, updatedAt: now });
      store().libraryChanged();
    });
  const remove = (p: StoredProcess) =>
    run(async () => {
      if (!window.confirm(`„${p.name}“ endgültig löschen?\n\nDas kann nicht rückgängig gemacht werden (ausser über eine Sicherungsdatei).`)) return;
      await deleteProcess(p.id);
      if (p.id === currentId) await store().newProcess({ skipSave: true });
      store().libraryChanged();
    });
  const newOne = () =>
    run(async () => {
      // filed in the folder shown now
      store().setLibraryFolder(here);
      await store().newProcess();
      close();
    });

  // --- folders ---
  const newFolder = () =>
    run(async () => {
      const now = new Date().toISOString();
      const f: StoredFolder = { id: newFolderId(), name: uniqueFolderName("Neuer Ordner", childFolders(folders, here).map((x) => x.name)), ...(here ? { parentId: here } : {}), createdAt: now, updatedAt: now };
      await putFolders([f]);
      setFolders([...folders, f]);
      setEditing({ kind: "folder", id: f.id, name: f.name });
      store().libraryChanged();
    });
  const renameFolder = (f: StoredFolder, name: string) =>
    run(async () => {
      setEditing(undefined);
      const clean = name.trim();
      if (!clean || clean === f.name) return;
      const unique = uniqueFolderName(clean, childFolders(folders, f.parentId).filter((x) => x.id !== f.id).map((x) => x.name));
      await putFolders([{ ...f, name: unique, updatedAt: new Date().toISOString() }]);
      if (unique !== clean) setNote({ text: `Den Namen „${clean}“ gibt es hier schon – der Ordner heisst „${unique}“.` });
      store().libraryChanged();
    });
  const removeFolder = (f: StoredFolder) =>
    run(async () => {
      const c = countInFolder(folders, items, f.id);
      const inside = c.processes || c.folders ? `\n\nDer Inhalt (${c.processes} Prozess(e), ${c.folders} Unterordner) wird nicht gelöscht, sondern nach „${pathText(f.parentId)}“ verschoben.` : "";
      if (!window.confirm(`Ordner „${f.name}“ löschen?${inside}`)) return;
      const plan = deleteFolderPlan(folders, items, f.id);
      if (plan.processes.length) await putProcesses(plan.processes);
      if (plan.folders.length) await putFolders(plan.folders);
      await deleteFolderRecord(f.id);
      // the folder shown right now is gone: show where its content went
      if (chosen === f.id) store().setLibraryFolder(f.parentId);
      store().libraryChanged();
    });
  /** move a process or a folder into a folder (undefined = top level) */
  const move = (item: DragItem, target?: string) =>
    run(async () => {
      if (item.kind === "process") {
        const p = items.find((x) => x.id === item.id);
        if (!p || folderOfItem(p) === target) return;
        // the folder is not a change of the process: "updatedAt" stays
        await putProcess({ ...p, folderId: target });
        setNote({ text: `„${p.name}“ verschoben nach „${pathText(target)}“.` });
      } else {
        const f = folders.find((x) => x.id === item.id);
        if (!f || f.parentId === target) return;
        if (!canMoveFolder(folders, f.id, target)) {
          setNote({ text: "Ein Ordner kann nicht in sich selbst oder einen seiner Unterordner verschoben werden.", error: true });
          return;
        }
        const name = uniqueFolderName(f.name, childFolders(folders, target).map((x) => x.name));
        await putFolders([{ ...f, name, parentId: target, updatedAt: new Date().toISOString() }]);
        setNote({ text: `Ordner „${f.name}“ verschoben nach „${pathText(target)}“.` });
      }
      store().libraryChanged();
    });

  // --- drag and drop ---
  const dragProps = (item: DragItem) => ({
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
      e.dataTransfer.effectAllowed = "move";
    },
  });
  const dropProps = (target: string | undefined) => {
    const key = target ?? "__root__";
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (dropTarget !== key) setDropTarget(key);
      },
      onDragLeave: () => setDropTarget((d) => (d === key ? undefined : d)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setDropTarget(undefined);
        const raw = e.dataTransfer.getData(DRAG_TYPE);
        if (raw) void move(JSON.parse(raw) as DragItem, target);
      },
      "data-drop": dropTarget === key ? "on" : undefined,
    };
  };

  /** options for "Verschieben nach …" (a folder not into itself) */
  const moveOptions = (item: DragItem) => [
    { id: "", label: ROOT_LABEL },
    ...folderTree(folders)
      .filter(({ folder }) => item.kind === "process" || canMoveFolder(folders, item.id, folder.id))
      .map(({ folder, depth }) => ({ id: folder.id, label: `${"\u00a0\u00a0".repeat(depth + 1)}${folder.name}` })),
  ];
  const MoveSelect = ({ item, current }: { item: DragItem; current?: string }) => (
    <select
      className="lib-move"
      value=""
      aria-label="Verschieben nach"
      title="In einen anderen Ordner verschieben"
      onChange={(e) => {
        const v = e.target.value;
        if (!v) return; // the "Verschieben nach…" placeholder
        void move(item, v === "__root__" ? undefined : v);
      }}
    >
      <option value="">Verschieben nach…</option>
      {moveOptions(item).map((o) => (
        <option key={o.id || "root"} value={o.id || "__root__"} disabled={(o.id || undefined) === current}>
          {o.label}
        </option>
      ))}
    </select>
  );

  const backup = () =>
    run(async () => {
      await store().saveNow();
      const all = await listProcesses();
      const versions = await listAllVersions();
      const fs = await listFolders();
      const day = new Date().toISOString().slice(0, 10);
      downloadBlob(new Blob([JSON.stringify(makeBackup(all, new Date(), versions, fs))], { type: "application/json" }), `flowcraft-bibliothek-${day}.json`);
      setNote({ text: `${all.length} Prozess(e), ${fs.length} Ordner und ${versions.length} Version(en) in die Sicherungsdatei geschrieben.` });
    });
  const restore = (file: File | undefined) =>
    run(async () => {
      if (!file) return;
      const text = await file.text();
      const incoming = parseBackup(text);
      const res = mergeBackup(await listProcesses(), incoming);
      await putProcesses(res.write);
      const newFolders = mergeFolders(await listFolders(), parseBackupFolders(text));
      if (newFolders.length) await putFolders(newFolders);
      // Versions are immutable: add the ones not yet present.
      const known = new Set((await listAllVersions()).map((v) => v.id));
      const newVersions = parseBackupVersions(text).filter((v) => !known.has(v.id));
      if (newVersions.length) await putVersions(newVersions);
      store().libraryChanged();
      setNote({ text: `Sicherung geladen: ${res.added} neu, ${res.updated} aktualisiert, ${res.skipped} bereits aktuell, ${newFolders.length} Ordner, ${newVersions.length} Version(en) übernommen.` });
    });

  const renameInput = (value: string, onDone: (v: string) => void) => (
    <input
      className="lib-rename"
      value={value}
      autoFocus
      onFocus={(e) => e.target.select()}
      onChange={(e) => setEditing((ed) => ed && { ...ed, name: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(value);
        if (e.key === "Escape") {
          e.stopPropagation();
          setEditing(undefined);
        }
      }}
      onBlur={() => onDone(value)}
    />
  );
  const counts = (f: StoredFolder) => {
    const c = countInFolder(folders, items, f.id);
    return `${c.processes} Prozess${c.processes === 1 ? "" : "e"}${c.folders ? ` · ${c.folders} Unterordner` : ""}`;
  };

  return (
    <div className="lib-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="lib-dialog" role="dialog" aria-label="Prozessbibliothek">
        <div className="lib-head">
          <h3>Prozessbibliothek</h3>
          <button className="lib-close" onClick={close} title="Schliessen (Esc)">✕</button>
        </div>
        <div className="lib-tools">
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="In allen Ordnern suchen…" autoFocus />
          <button onClick={() => void newFolder()} title={`Neuer Ordner in „${pathText(here)}“`}>＋ Ordner</button>
          <button onClick={() => void newOne()} title={`Neuer Prozess in „${pathText(here)}“`}>＋ Neuer Prozess</button>
        </div>

        <div className="lib-body">
          <nav className="lib-tree" aria-label="Ordner">
            <button className={`lib-tree-item${!here && !searching ? " active" : ""}`} onClick={() => choose(undefined)} {...dropProps(undefined)}>
              📚 {ROOT_LABEL}
              <span className="lib-tree-count">{items.length}</span>
            </button>
            {folderTree(folders).map(({ folder, depth }) => (
              <button
                key={folder.id}
                className={`lib-tree-item${here === folder.id && !searching ? " active" : ""}`}
                style={{ paddingLeft: 10 + (depth + 1) * 14 }}
                onClick={() => choose(folder.id)}
                {...dragProps({ kind: "folder", id: folder.id })}
                {...dropProps(folder.id)}
                title={pathText(folder.id)}
              >
                📁 {folder.name}
                <span className="lib-tree-count">{countInFolder(folders, items, folder.id).processes}</span>
              </button>
            ))}
          </nav>

          <div className="lib-content">
            <div className="lib-crumbs">
              {searching ? (
                <span>Suchergebnis für „{query}“ in allen Ordnern</span>
              ) : (
                <>
                  <button className="lib-crumb" onClick={() => choose(undefined)} {...dropProps(undefined)}>{ROOT_LABEL}</button>
                  {folderPath(folders, here).map((f) => (
                    <span key={f.id}>
                      {" › "}
                      <button className="lib-crumb" onClick={() => choose(f.id)} {...dropProps(f.id)}>{f.name}</button>
                    </span>
                  ))}
                </>
              )}
            </div>
            <div className="lib-list">
              {items.length === 0 && folders.length === 0 && <p className="muted lib-empty">Noch keine Prozesse gespeichert. Sobald du ein Diagramm bearbeitest oder generierst, wird es hier automatisch abgelegt.</p>}
              {searching && shownFolders.length + shownItems.length === 0 && <p className="muted lib-empty">Nichts passt zu „{query}“.</p>}
              {!searching && (items.length > 0 || folders.length > 0) && shownFolders.length + shownItems.length === 0 && (
                <p className="muted lib-empty">Dieser Ordner ist leer. Prozesse hierher ziehen oder über „Verschieben nach…“ ablegen; „＋ Neuer Prozess“ legt einen neuen hier an.</p>
              )}

              {shownFolders.map((f) => (
                <div key={f.id} className="lib-row lib-folder" {...dragProps({ kind: "folder", id: f.id })} {...dropProps(f.id)}>
                  <div className="lib-main" onDoubleClick={() => choose(f.id)}>
                    {editing?.kind === "folder" && editing.id === f.id ? (
                      renameInput(editing.name, (v) => void renameFolder(f, v))
                    ) : (
                      <span className="lib-name">📁 {f.name}</span>
                    )}
                    <span className="lib-date">{searching ? `${pathText(f.parentId)} · ` : ""}{counts(f)}</span>
                  </div>
                  <div className="lib-actions">
                    <button onClick={() => choose(f.id)}>Öffnen</button>
                    <button onClick={() => setEditing({ kind: "folder", id: f.id, name: f.name })}>Umbenennen</button>
                    <MoveSelect item={{ kind: "folder", id: f.id }} current={f.parentId} />
                    <button className="danger" onClick={() => void removeFolder(f)} title="Ordner löschen – der Inhalt bleibt erhalten">Löschen</button>
                  </div>
                </div>
              ))}

              {shownItems.map((p) => (
                <div key={p.id} className={`lib-row${p.id === currentId ? " current" : ""}`} {...dragProps({ kind: "process", id: p.id })}>
                  <div className="lib-main" onDoubleClick={() => void openOne(p.id)}>
                    {editing?.kind === "process" && editing.id === p.id ? (
                      renameInput(editing.name, (v) => void rename(p, v))
                    ) : (
                      <span className="lib-name">
                        {p.name}
                        {p.id === currentId && <em> · geöffnet</em>}
                        {openImprovementCount(p.review) > 0 && (
                          <span className="lib-ideas" title="Verbesserungsvorschläge, über die noch nicht entschieden ist – beim Öffnen werden sie gezeigt">
                            💡 {openImprovementCount(p.review)} offen
                          </span>
                        )}
                      </span>
                    )}
                    <span className="lib-date">{searching ? `${pathText(folderOfItem(p))} · ` : ""}{formatDate(p.updatedAt)}</span>
                  </div>
                  <div className="lib-actions">
                    <button onClick={() => void openOne(p.id)} disabled={p.id === currentId}>Öffnen</button>
                    <button onClick={() => setEditing({ kind: "process", id: p.id, name: p.name })} title="Umbenennen">Umbenennen</button>
                    <button onClick={() => void duplicate(p)} title="Kopie anlegen">Duplizieren</button>
                    <MoveSelect item={{ kind: "process", id: p.id }} current={folderOfItem(p)} />
                    <button className="danger" onClick={() => void remove(p)} title="Löschen">Löschen</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {note && <p className={`lib-note${note.error ? " error" : ""}`}>{note.text}</p>}
        <div className="lib-foot">
          <span className="muted">
            Gespeichert nur in diesem Browser auf diesem Gerät. Regelmässig sichern – Browserdaten löschen oder eine neue Adresse heisst leere Bibliothek.
            {diag && <><br /><small className="lib-diag">{diag}</small></>}
          </span>
          <div className="lib-foot-actions">
            <button onClick={() => void backup()}>Bibliothek sichern</button>
            <button onClick={() => fileRef.current?.click()}>Sicherung laden</button>
            <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ""; }} />
          </div>
        </div>
      </div>
    </div>
  );
}

/** All folders in tree order with their depth. */
function folderTree(folders: StoredFolder[]): { folder: StoredFolder; depth: number }[] {
  const out: { folder: StoredFolder; depth: number }[] = [];
  const walk = (parent: string | undefined, depth: number) => {
    for (const f of childFolders(folders, parent)) {
      out.push({ folder: f, depth });
      if (depth < 20) walk(f.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return out;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("de-CH", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
