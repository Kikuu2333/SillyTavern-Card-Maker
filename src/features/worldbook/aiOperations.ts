import { genId } from "../../utils/id";
import { asRecord } from "../../utils/json";
import { newEntry, normalizeWorldBookKeywords, type FolderId, type WorldBook, type WorldBookEntry } from "../../types/worldbook";
import { addFolder, deleteFolder, indexWorldBook, moveEntries, renameFolder } from "./folders";

export interface WorldBookAuthoringOptions {
  placement: "auto" | "folder" | "root";
  folderId: FolderId;
  allowCreateFolders: boolean;
  bodies: "excerpt" | "manual" | "full";
}

export function normalizeWorldBookAuthoring(value?: Partial<WorldBookAuthoringOptions>): WorldBookAuthoringOptions {
  return {
    placement: value?.placement === "folder" || value?.placement === "root" ? value.placement : "auto",
    folderId: typeof value?.folderId === "string" ? value.folderId : null,
    allowCreateFolders: value?.allowCreateFolders === true,
    bodies: value?.bodies === "manual" || value?.bodies === "full" ? value.bodies : "excerpt",
  };
}

export const WORLD_BOOK_ACTIONS = {
  create_entry: "新增条目",
  update_entry: "修改条目",
  create_folder: "创建文件夹",
  move_entry: "移动条目",
  rename_folder: "重命名文件夹",
  delete_entry: "删除条目",
  delete_folder: "删除文件夹",
} as const;

type Action = keyof typeof WORLD_BOOK_ACTIONS;
type Fields = Record<string, unknown>;
type EntryFields = Pick<WorldBookEntry, "name" | "keys" | "secondaryKeys" | "content" | "enabled" | "constant" | "selective" | "order" | "position">;

export interface WorldBookPlanRow {
  action: string;
  target: string;
  status: "valid" | "failed" | "unchanged";
  detail: string;
  preview?: string;
  destructive?: boolean;
}

export interface WorldBookPlan {
  before: WorldBook;
  after: WorldBook;
  rows: WorldBookPlanRow[];
  valid: number;
  failed: number;
  unchanged: number;
}

const fieldsOf = {
  name: "name", keys: "keys", key: "keys", secondaryKeys: "secondaryKeys",
  keysecondary: "secondaryKeys", secondary_keys: "secondaryKeys", content: "content",
  enabled: "enabled", disable: "enabled", constant: "constant", selective: "selective",
  order: "order", position: "position",
} as const;

function requiredString(value: unknown, message: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(message);
  return value;
}

function parseFields(value: unknown): Partial<EntryFields> {
  const fields = asRecord(value);
  if (value !== fields || !Object.keys(fields).length) throw new Error("条目 fields 需要包含至少一个可编辑字段。");
  const result: Partial<EntryFields> = {};
  for (const [raw, item] of Object.entries(fields)) {
    if (!Object.prototype.hasOwnProperty.call(fieldsOf, raw)) throw new Error(`不支持条目字段 ${raw}。`);
    const key = fieldsOf[raw as keyof typeof fieldsOf];
    if (Object.prototype.hasOwnProperty.call(result, key)) throw new Error(`重复指定字段 ${key}。`);
    if (key === "keys" || key === "secondaryKeys") {
      if (!Array.isArray(item) || !item.every((part) => typeof part === "string"))
        throw new Error(`${raw} 需要字符串数组。`);
      result[key] = normalizeWorldBookKeywords(item);
    } else if (key === "name" || key === "content") {
      if (typeof item !== "string") throw new Error(`${raw} 需要字符串。`);
      result[key] = item;
    } else if (key === "enabled" || key === "constant" || key === "selective") {
      if (typeof item !== "boolean") throw new Error(`${raw} 需要布尔值。`);
      result[key] = raw === "disable" ? !item : item;
    } else if (key === "order") {
      if (typeof item !== "number" || !Number.isFinite(item)) throw new Error("order 需要有限数字。");
      result.order = item;
    } else {
      if (item === "before" || item === 0) result.position = "before";
      else if (item === "after" || item === 1) result.position = "after";
      else if (typeof item === "number" && Number.isInteger(item) && item >= 2 && item <= 7) result.position = item;
      else throw new Error("position 需要 before、after 或 0 到 7。");
    }
  }
  return result;
}

/** 兼容旧 entries 回复。提供过 ID 的项目始终走修改校验，即使该值为空或无效。 */
function responseOperations(response: Fields): { list: unknown[]; requiresBookId: boolean } {
  if ("operations" in response) {
    return { list: Array.isArray(response.operations) ? response.operations : [null], requiresBookId: true };
  }
  const entries = response.entries;
  const list = Array.isArray(entries) ? entries : Object.values(asRecord(entries));
  return {
    requiresBookId: false,
    list: list.map((item) => {
      const fields = asRecord(item);
      if (item !== fields) return null;
      const { id, bookId, ...patch } = fields;
      return {
        op: Object.prototype.hasOwnProperty.call(fields, "id") ? "update_entry" : "create_entry",
        id, bookId, fields: patch,
      };
    }),
  };
}

export function sameEntryValue(a: unknown, b: unknown): boolean {
  return Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((item, i) => Object.is(item, b[i])));
}

function affectedFolder(book: WorldBook, id: string, mode: "keep" | "recursive") {
  const index = indexWorldBook(book);
  const recursive = mode === "recursive";
  const entries = index.entriesInFolder(id, recursive);
  const folders = recursive
    ? [...index.walk(id)].map(({ folder }) => folder)
    : index.children.get(id) ?? [];
  return {
    detail: recursive
      ? `删除这个文件夹及 ${folders.length} 个子目录、${entries.length} 条条目。`
      : `删除这个文件夹，将 ${folders.length} 个直属子目录、${entries.length} 条直属条目移到父目录。`,
    preview: JSON.stringify({
      directories: folders.map(({ id: folderId }) => ({ id: folderId, path: pathOf(book, folderId) })),
      entries: entries.map(({ id: entryId, name }) => ({ id: entryId, name })),
    }, null, 2),
  };
}

function pathOf(book: WorldBook, id: FolderId): string {
  const names: string[] = [];
  const visited = new Set<string>();
  for (let next = id; next !== null && !visited.has(next);) {
    const folder = book.folders.find(({ id: folderId }) => folderId === next);
    if (!folder) break;
    visited.add(next);
    names.unshift(folder.name);
    next = folder.parentId;
  }
  return ["根目录", ...names].join(" / ");
}

export function planWorldBookOperations(
  response: Fields, request: WorldBook, current: WorldBook, options: WorldBookAuthoringOptions,
): WorldBookPlan {
  const { list, requiresBookId } = responseOperations(response);
  const rows: WorldBookPlanRow[] = [];
  let next = current;
  const requestEntries = new Map(request.entries.map((entry) => [entry.id, entry]));
  const requestFolders = new Set(request.folders.map(({ id }) => id));
  const tempFolders = new Map<string, string>();
  const tempEntries = new Set<string>();
  const reserved = new Set([...current.folders, ...current.entries].map(({ id }) => id));
  const allocate = () => {
    let id: string;
    do id = genId(); while (reserved.has(id));
    reserved.add(id);
    return id;
  };
  const folderReference = (ref: unknown, pendingTemp?: string): FolderId => {
    if (ref === null) return null;
    if (typeof ref === "string") {
      if (requestFolders.has(ref) && next.folders.some(({ id }) => id === ref)) return ref;
      throw new Error(`找不到本次请求中的有效文件夹 ID ${ref}。`);
    }
    const { tempId } = asRecord(ref);
    if (typeof tempId === "string") {
      if (pendingTemp === tempId) throw new Error(`临时文件夹 ${tempId} 不能引用自身，避免循环。`);
      const resolved = tempFolders.get(tempId);
      if (resolved && next.folders.some(({ id }) => id === resolved)) return resolved;
      throw new Error(`临时文件夹 ${tempId} 尚未成功创建。先创建父文件夹，不能循环引用。`);
    }
    throw new Error("文件夹需要有效 ID、临时引用或 null（根目录）。");
  };
  const label = (name: string, id: string) => `${name.trim() || "未命名"}（${id}）`;

  const apply = (op: Action, raw: Fields): Omit<WorldBookPlanRow, "action" | "status"> => {
    if (op === "create_folder") {
      if (!options.allowCreateFolders) throw new Error("本次请求未允许 AI 创建文件夹。");
      if (raw.id !== undefined) throw new Error("新文件夹的真实 ID 由程序分配。");
      const name = requiredString(raw.name, "文件夹名称不能为空。").trim();
      const temp = raw.tempId === undefined ? undefined : requiredString(raw.tempId, "临时文件夹标识不能为空。");
      if (temp && tempFolders.has(temp)) throw new Error(`重复的临时文件夹标识 ${temp}。`);
      const parentId = folderReference(raw.parentId === undefined ? null : raw.parentId, temp);
      const id = allocate();
      next = addFolder(next, { id, name, parentId });
      if (temp) tempFolders.set(temp, id);
      return { target: temp ?? name, detail: pathOf(next, id) };
    }

    if (op === "create_entry") {
      if (raw.id !== undefined) throw new Error("新增条目的真实 ID 由程序分配。");
      const patch = parseFields(raw.fields);
      const temp = raw.tempId === undefined ? undefined : requiredString(raw.tempId, "临时条目标识不能为空。");
      if (temp && tempEntries.has(temp)) throw new Error(`重复的临时条目标识 ${temp}。`);
      if (options.placement === "folder" && options.folderId === null)
        throw new Error("创作选项尚未指定目标文件夹。");
      const folderId = options.placement === "root" ? null
        : options.placement === "folder" ? folderReference(options.folderId)
          : folderReference(raw.folderId === undefined ? null : raw.folderId);
      const entry = { ...newEntry(allocate()), ...patch, folderId };
      next = { ...next, entries: [...next.entries, entry] };
      if (temp) tempEntries.add(temp);
      return { target: entry.name || temp || "未命名条目", detail: `新增到 ${pathOf(next, folderId)}`, preview: JSON.stringify(patch, null, 2) };
    }

    const id = requiredString(raw.id, "操作既有资源需要真实稳定 ID。");
    if (op === "rename_folder" || op === "delete_folder") {
      const folder = requestFolders.has(id) && next.folders.find((item) => item.id === id);
      if (!folder) throw new Error(`找不到本次请求中的文件夹 ID ${id}，它可能已失效或属于其他世界书。`);
      if (op === "rename_folder") {
        const name = requiredString(raw.name, "文件夹名称不能为空。").trim();
        const before = pathOf(next, id);
        next = renameFolder(next, id, name);
        return { target: label(folder.name, id), detail: `${before} → ${pathOf(next, id)}` };
      }
      if (raw.mode !== "keep" && raw.mode !== "recursive") throw new Error("删除文件夹需要指定 keep 或 recursive。");
      const effects = affectedFolder(next, id, raw.mode);
      const target = `${pathOf(next, id)}（${id}）`;
      next = deleteFolder(next, id, raw.mode);
      return { target, ...effects, destructive: true };
    }

    const sent = requestEntries.get(id);
    const live = current.entries.find((entry) => entry.id === id);
    const entry = next.entries.find((item) => item.id === id);
    if (!sent || !entry || !live) throw new Error(`找不到本次请求中的条目 ID ${id}，它可能已失效或属于其他世界书。`);
    const target = label(entry.name, id);
    if (op === "update_entry") {
      const patch = parseFields(raw.fields);
      const keys = Object.keys(patch) as (keyof EntryFields)[];
      const conflicts = keys.filter((key) => !sameEntryValue(sent[key], live[key]) && !sameEntryValue(patch[key], live[key]));
      if (conflicts.length) throw new Error(`发送后字段已修改：${conflicts.join("、")}。请根据当前内容重新生成此操作。`);
      if (keys.some((key) => !sameEntryValue(patch[key], entry[key]))) {
        next = { ...next, entries: next.entries.map((item) => item.id === id ? { ...item, ...patch } : item) };
      }
      return { target, detail: `修改字段 ${keys.join("、")}`, preview: JSON.stringify(patch, null, 2) };
    }
    if (op === "move_entry") {
      const folderId = folderReference(raw.folderId);
      if (live.folderId !== sent.folderId && live.folderId !== folderId)
        throw new Error("请求发出后条目已被移动。请根据当前目录重新生成此操作。");
      const before = pathOf(next, entry.folderId);
      next = moveEntries(next, new Set([id]), folderId);
      return { target, detail: `${before} → ${pathOf(next, folderId)}` };
    }
    next = { ...next, entries: next.entries.filter((item) => item.id !== id) };
    return { target, detail: `从 ${pathOf(next, entry.folderId)} 删除此条目。`, destructive: true };
  };

  const targetMismatch = request.id !== current.id ||
    ((requiresBookId || "bookId" in response) && response.bookId !== request.id);
  if (!targetMismatch && Array.isArray(response.operations) && !response.operations.length) {
    rows.push({ action: "本次请求", target: current.name, status: "unchanged", detail: "AI 返回空计划。" });
    return { before: current, after: current, rows, valid: 0, failed: 0, unchanged: 1 };
  }
  const ops = list.length ? list : [null];
  for (const item of ops) {
    const raw = asRecord(item);
    const op = typeof raw.op === "string" ? raw.op : "";
    const action = WORLD_BOOK_ACTIONS[op as Action] && Object.prototype.hasOwnProperty.call(WORLD_BOOK_ACTIONS, op)
      ? WORLD_BOOK_ACTIONS[op as Action] : op || "未识别操作";
    const target = [raw.id, raw.tempId, raw.name, asRecord(raw.fields).name, raw.bookId, response.bookId]
      .find((value): value is string => typeof value === "string") ?? "—";
    const previous = next;
    try {
      if (targetMismatch || (raw.bookId !== undefined && raw.bookId !== request.id)) {
        throw new Error(`目标世界书不匹配。仅允许本次请求中的世界书 ${request.id}。`);
      }
      if (!Object.prototype.hasOwnProperty.call(WORLD_BOOK_ACTIONS, op)) {
        throw new Error(list.length ? "返回了不支持的操作或无效结构。" : "AI 未返回可用操作。");
      }
      const result = apply(op as Action, raw);
      rows.push({ action, ...result, status: next === previous ? "unchanged" : "valid" });
    } catch (err) {
      rows.push({ action, target, status: "failed", detail: err instanceof Error ? err.message : String(err) });
    }
  }
  return {
    before: current, after: next, rows,
    valid: rows.filter(({ status }) => status === "valid").length,
    failed: rows.filter(({ status }) => status === "failed").length,
    unchanged: rows.filter(({ status }) => status === "unchanged").length,
  };
}
