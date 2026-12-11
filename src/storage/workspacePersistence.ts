import type { Workspace } from "./workspace";
import { isTauri } from "../utils/fileio";

const KEY = "stcm.workspace";
const VERSION = 1;
type Problem = "read-failed" | "damaged" | "unsupported-version" | "migration-failed";
export type WorkspaceStatus = {
  kind: "loading" | "missing" | "loaded" | "pending" | "saved" | "failed" | Problem;
  message?: string;
  savedAt?: Date;
  originalAvailable?: boolean;
};
type SaveResult = { ok: true } | { ok: false; error: unknown };
type Patch = Partial<Workspace> | ((current: Workspace) => Partial<Workspace>);
type Pending = (result: SaveResult) => void;

class WorkspaceProblem extends Error {
  constructor(readonly kind: Problem, message: string) { super(message); }
}

const arrays = ["characters", "worldbooks", "presets", "apiProfiles", "outputProtocols", "regexTemplates", "skills", "links"];
const records = ["settings", "regexLibrary", "simulation", "regexWorkbench", "chats", "chatSessions",
  "snapshots", "workspaces", "prompts", "activeProfileIds", "precisionReferences", "activeSkills", "efforts"];
const strings = ["jsonData", "activeCharacterId", "activeWorldBookId", "activePresetId"];
const legacy = [["character", "characters"], ["worldbook", "worldbooks"], ["preset", "presets"]] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseWorkspace(raw: string): Workspace {
  let value: unknown;
  try { value = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw new WorkspaceProblem("damaged", "工作区 JSON 无法解析。"); }
  if (!isRecord(value)) throw new WorkspaceProblem("damaged", "工作区根节点必须是对象。");
  if (Object.prototype.hasOwnProperty.call(value, "workspaceSchemaVersion") && value.workspaceSchemaVersion !== VERSION) {
    throw new WorkspaceProblem("unsupported-version", "当前程序无法读取此工作区版本。请使用创建它的版本或恢复兼容副本。");
  }
  const bad = [...arrays.filter((key) => key in value && !Array.isArray(value[key])),
    ...records.filter((key) => key in value && !isRecord(value[key])),
    ...strings.filter((key) => key in value && typeof value[key] !== "string")];
  for (const [old, next] of legacy) {
    if ((old in value && value[old] != null && !isRecord(value[old])) ||
        (Array.isArray(value[next]) && !value[next].every(isRecord))) bad.push(next);
  }
  for (const key of ["entries", "folders", "groups"]) {
    if (isRecord(value.regexLibrary) && key in value.regexLibrary && !Array.isArray(value.regexLibrary[key])) {
      bad.push("regexLibrary." + key);
    }
  }
  if (bad.length) throw new WorkspaceProblem("damaged", "工作区字段格式异常（" + [...new Set(bad)].join("、") + "）。");
  return value as Workspace;
}

export interface WorkspaceIO {
  read(): Promise<string | null>;
  write(content: string, expected: string | null, recoveryPoint: boolean): Promise<void>;
}

// Older Web runtimes may lack Web Locks. IndexedDB serializes this short synchronous
// localStorage operation across windows sharing the same origin.
async function browserWriteLock(write: () => void) {
  if (typeof navigator !== "undefined" && navigator.locks) {
    await navigator.locks.request(KEY, write);
    return;
  }
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open("stcm.workspace.lock", 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore("lock");
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => resolve(opening.result);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("lock", "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("无法锁定浏览器工作区。"));
      tx.objectStore("lock").get(0).onsuccess = () => {
        try { write(); }
        catch (error) { reject(error); tx.abort(); }
      };
    });
  } finally { db.close(); }
}

function browserIO(): WorkspaceIO {
  return {
    async read() { return localStorage.getItem(KEY); },
    async write(content, expected, recoveryPoint) {
      const write = () => {
        if (localStorage.getItem(KEY) !== expected) throw new Error("工作区已在其他窗口更新。请先导出需要保留的草稿，然后重新加载。");
        if (recoveryPoint && expected !== null) localStorage.setItem(KEY + ".recovery", expected);
        localStorage.setItem(KEY, content);
      };
      await browserWriteLock(write);
    },
  };
}

function defaultIO(): WorkspaceIO {
  if (!isTauri()) return browserIO();
  return {
    async read() {
      const { invoke } = await import("@tauri-apps/api/core");
      return invoke<string | null>("read_workspace_snapshot");
    },
    async write(content, expected, recoveryPoint) {
      const { invoke } = await import("@tauri-apps/api/core");
      const expectedHash = expected === null ? null : Array.from(new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected)),
      ), (byte) => byte.toString(16).padStart(2, "0")).join("");
      await invoke("write_workspace_snapshot", { content, expectedHash, recoveryPoint });
    },
  };
}

/** One staged state, one writer. Acknowledgements belong to the batch actually written. */
export function createWorkspacePersistence(io: WorkspaceIO, delay = 180) {
  let cache: Workspace = {};
  let raw: string | null | undefined;
  let loading: Promise<void> | undefined;
  let status: WorkspaceStatus = { kind: "loading" };
  let blocked = false;
  let needsRecoveryPoint = false;
  let writing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Pending[] = [];
  let firstQueuedAt = 0;
  let dirty = false;
  const listeners = new Set<() => void>();

  const publish = (next: WorkspaceStatus) => {
    status = next;
    for (const listener of listeners) listener();
  };

  const initialize = () => loading ??= (async () => {
    try { raw = await io.read(); }
    catch {
      blocked = true;
      publish({ kind: "read-failed", message: "无法读取工作区。请检查应用数据目录或浏览器存储权限，再重新加载。" });
      return;
    }
    try {
      cache = raw === null ? {} : parseWorkspace(raw);
      needsRecoveryPoint = legacy.some(([old, next]) => cache[old] != null && !cache[next]) ||
        Boolean(cache.chats && !cache.chatSessions);
      publish({ kind: raw === null ? "missing" : "loaded" });
    } catch (error) {
      blocked = true;
      publish({ kind: (error as WorkspaceProblem).kind, message: (error as Error).message, originalAvailable: true });
    }
  })();

  async function flush() {
    clearTimeout(timer);
    if (writing || !dirty || blocked) return;
    firstQueuedAt = 0;
    writing = true;
    dirty = false;
    const batch = pending;
    pending = [];
    const snapshot = cache;
    let result: SaveResult = { ok: false, error: new Error("工作区保存未完成。") };
    try {
      const next = JSON.stringify(snapshot);
      if (next !== raw) {
        try { await io.write(next, raw ?? null, needsRecoveryPoint); }
        catch (error) {
          if (needsRecoveryPoint) throw new WorkspaceProblem("migration-failed", "未能建立恢复点或提交旧工作区迁移。原存档保持原状。 " + String(error));
          throw error;
        }
        raw = next;
        needsRecoveryPoint = false;
      }
      result = { ok: true };
      publish({ kind: dirty ? "pending" : "saved", savedAt: new Date() });
    } catch (error) {
      dirty = true;
      result = { ok: false, error };
      publish({ kind: error instanceof WorkspaceProblem ? error.kind : "failed",
        message: String(error), savedAt: status.savedAt, originalAvailable: raw != null });
    } finally {
      writing = false;
      for (const complete of batch) complete(result);
      if (pending.length) schedule();
    }
  }

  function schedule() {
    clearTimeout(timer);
    if (!firstQueuedAt) firstQueuedAt = Date.now();
    timer = setTimeout(() => { void flush(); }, Math.min(delay, Math.max(0, 550 - (Date.now() - firstQueuedAt))));
  }

  function stage(patch: Patch, onError?: (error: unknown) => void): Promise<SaveResult> {
    if (blocked) {
      const error = new Error(status.message);
      onError?.(error);
      return Promise.resolve({ ok: false, error });
    }
    cache = { ...cache, ...(typeof patch === "function" ? patch(cache) : patch) };
    dirty = true;
    publish({ kind: "pending", savedAt: status.savedAt });
    return new Promise((resolve) => {
      pending.push((result) => {
        resolve(result);
        if (!result.ok) onError?.(result.error);
      });
      if (!writing) schedule();
    });
  }

  return {
    async load() { await initialize(); return cache; },
    status: () => status,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    update(patch: Patch, onError?: (error: unknown) => void) {
      return status.kind === "loading" ? initialize().then(() => stage(patch, onError)) : stage(patch, onError);
    },
    retry() {
      return status.kind === "loading" ? initialize().then(() => stage({})) : stage({});
    },
    flush,
    original: () => raw ?? null,
    draft: () => JSON.stringify(cache),
    async restore(content: string) {
      await initialize();
      parseWorkspace(content);
      if (!blocked || raw === undefined) throw new Error("此状态无法在应用内替换工作区，请先手动保留原件并处理读取问题。");
      await io.write(content, raw, true);
      // Keep existing providers frozen until the application reloads the restored workspace.
    },
  };
}

const persistence = createWorkspacePersistence(defaultIO());
export const {
  load: loadWorkspace, status: getWorkspaceStatus, subscribe: subscribeWorkspace,
  update: updateWorkspace, retry: retryWorkspaceSave, original: workspaceOriginal, draft: workspaceDraft, restore: restoreWorkspaceFile,
} = persistence;

if (typeof window !== "undefined") window.addEventListener("pagehide", () => { void persistence.flush(); });
