import { describe, expect, it } from "vitest";
import {
  canMoveFolder,
  childFolders,
  countInFolder,
  deleteFolderPlan,
  folderPath,
  makeBackup,
  mergeFolders,
  parseBackupFolders,
  uniqueFolderName,
  type StoredFolder,
  type StoredProcess,
} from "../src/core/library/library";

/** Library folders: tree, moving, deleting without losing processes, backup. */
const T = "2026-12-01T10:00:00.000Z";
const f = (id: string, name: string, parentId?: string): StoredFolder => ({ id, name, ...(parentId ? { parentId } : {}), createdAt: T, updatedAt: T });
const p = (id: string, folderId?: string): StoredProcess => ({ id, name: id, xml: "<definitions/>", sourceText: "", ...(folderId ? { folderId } : {}), createdAt: T, updatedAt: T });

const FOLDERS = [f("fin", "Finanzen"), f("kred", "Kreditoren", "fin"), f("deb", "Debitoren", "fin"), f("mahn", "Mahnwesen", "deb"), f("bau", "Bau")];
const PROCS = [p("p1", "kred"), p("p2", "mahn"), p("p3", "deb"), p("p4"), p("p5", "gibtsnicht")];

describe("library folders", () => {
  it("tree: children sorted by name, path from the top", () => {
    expect(childFolders(FOLDERS).map((x) => x.name)).toEqual(["Bau", "Finanzen"]);
    expect(childFolders(FOLDERS, "fin").map((x) => x.name)).toEqual(["Debitoren", "Kreditoren"]);
    expect(folderPath(FOLDERS, "mahn").map((x) => x.name)).toEqual(["Finanzen", "Debitoren", "Mahnwesen"]);
    expect(folderPath(FOLDERS, undefined)).toEqual([]);
    // a folder whose parent is gone counts as top level
    expect(childFolders([...FOLDERS, f("waise", "Waise", "weg")]).map((x) => x.name)).toContain("Waise");
  });

  it("counts processes in a folder and below it", () => {
    expect(countInFolder(FOLDERS, PROCS, "fin")).toEqual({ processes: 3, folders: 3 });
    expect(countInFolder(FOLDERS, PROCS, "bau")).toEqual({ processes: 0, folders: 0 });
  });

  it("a folder never moves into itself or below itself", () => {
    expect(canMoveFolder(FOLDERS, "fin", "mahn")).toBe(false);
    expect(canMoveFolder(FOLDERS, "fin", "fin")).toBe(false);
    expect(canMoveFolder(FOLDERS, "mahn", "bau")).toBe(true);
    expect(canMoveFolder(FOLDERS, "mahn", undefined)).toBe(true);
  });

  it("deleting a folder keeps its content: one level up", () => {
    const plan = deleteFolderPlan(FOLDERS, PROCS, "deb", "2026-12-02T00:00:00.000Z");
    expect(plan.folders.map((x) => [x.id, x.parentId])).toEqual([["mahn", "fin"]]);
    expect(plan.processes.map((x) => [x.id, x.folderId])).toEqual([["p3", "fin"]]);
    const top = deleteFolderPlan(FOLDERS, PROCS, "fin");
    expect(top.folders.every((x) => x.parentId === undefined)).toBe(true);
  });

  it("unique names next to each other", () => {
    expect(uniqueFolderName("Neuer Ordner", [])).toBe("Neuer Ordner");
    expect(uniqueFolderName("Neuer Ordner", ["Neuer Ordner", "neuer ordner 2"])).toBe("Neuer Ordner 3");
    expect(uniqueFolderName("  ", [])).toBe("Neuer Ordner");
  });

  it("backup carries the folders; restore keeps the newer one and repairs dangling parents", () => {
    const text = JSON.stringify(makeBackup(PROCS, new Date(T), [], [...FOLDERS, f("loop", "Selbst", "loop"), f("x", "Ohne Eltern", "weg")]));
    const back = parseBackupFolders(text);
    expect(back).toHaveLength(7);
    expect(back.find((x) => x.id === "loop")!.parentId).toBeUndefined();
    expect(back.find((x) => x.id === "x")!.parentId).toBeUndefined();
    expect(back.find((x) => x.id === "mahn")!.parentId).toBe("deb");
    expect(JSON.parse(text).processes.find((x: StoredProcess) => x.id === "p1").folderId).toBe("kred");
    // older backups have no folders
    expect(parseBackupFolders(JSON.stringify({ format: "flowcraft-library", version: 1, processes: [] }))).toEqual([]);
    const newer = { ...f("fin", "Finanzen & Controlling"), updatedAt: "2026-12-05T00:00:00.000Z" };
    expect(mergeFolders(FOLDERS, [newer, f("kred", "alt"), f("neu", "Neu")]).map((x) => x.id)).toEqual(["fin", "neu"]);
  });
});
