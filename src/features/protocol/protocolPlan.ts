import { CHARACTER_TEXT_FIELDS, type CharacterCard } from "../../types/character";
import type { OutputField, OutputProtocol, RegexProtocolBinding } from "../../types/protocol";
import type { RegexAssociation, RegexLibrary } from "../../types/regex";
import { newWorldBook, type WorldBook } from "../../types/worldbook";
import type { Preset } from "../../types/preset";
import type { Link } from "../../storage/workspace";
import { asRecord } from "../../utils/json";
import { planRegexOperations, regexFields } from "../regex/regexAiOperations";
import { normalizeWorldBookAuthoring, planWorldBookOperations } from "../worldbook/aiOperations";
import { newOutputField, newProtocol, protocolError, readBindings, readProtocols } from "./protocolData";
import { compileProtocol } from "./protocolFormat";

export interface ProtocolWorkspace {
  protocols: OutputProtocol[];
  books: WorldBook[];
  library: RegexLibrary;
  cards: CharacterCard[];
  links: Link[];
  presets?: Preset[];
}
export type ResourceKind = "protocol" | "book" | "entry" | "script" | "group" | "card" | "field";
export const resourceKey = (kind: ResourceKind, ...ids: string[]) => JSON.stringify([kind, ...ids]);

export interface PlanChange { path: string; before: unknown; after: unknown }
export interface PlanResource {
  kind: Exclude<ResourceKind, "field">;
  id: string;
  parentId?: string;
  name: string;
  changes: PlanChange[];
  deleted: boolean;
}
export interface ProtocolPlan {
  before: ProtocolWorkspace;
  after: ProtocolWorkspace;
  summary: string;
  rows: PlanResource[];
  errors: string[];
  destructive: boolean;
  createdKeys?: string[];
  authorization?: { key: string; operations: string[] }[];
}

const protocolKeys = ["name", "description", "format", "blockTag"];
const fieldKeys = ["key", "outputName", "displayName", "aliases", "type", "required", "constraints", "description",
  "example", "valueSource", "updateRule", "initialValue"];
const operations: Record<string, string[]> = {
  create_protocol: ["tempId", "fields"],
  update_protocol: ["id", "fields"],
  delete_protocol: ["id"],
  add_field: ["id", "fields"],
  update_field: ["id", "fieldId", "fields"],
  remove_field: ["id", "fieldId"],
  order_fields: ["id", "fieldIds"],
  create_book: ["tempId", "name"],
  create_entry: ["bookId", "tempId", "fields", "folderId", "protocolIds"],
  update_entry: ["bookId", "id", "fields"],
  patch_entry: ["bookId", "id", "before", "after", "start"],
  append_entry: ["bookId", "id", "text"],
  delete_entry: ["bookId", "id"],
  entry_protocols: ["bookId", "id", "protocolIds"],
  create_script: ["tempId", "fields", "folderId"],
  update_script: ["id", "fields"],
  patch_text: ["id", "field", "before", "after", "start"],
  delete_script: ["id"],
  generate_regex: ["id", "tempId", "protocolId", "compatible", "fields", "folderId"],
  script_protocols: ["id", "bindings"],
  create_group: ["tempId", "name", "scriptIds", "protocolIds"],
  set_group_members: ["id", "scriptIds"],
  group_protocols: ["id", "protocolIds"],
  card_rp: ["id", "protocolIds", "worldBookIds", "regex"],
  patch_card: ["id", "field", "before", "after", "start"],
};

function operationType(operation: Record<string, unknown>) {
  const hasOwn = (key: string) => Object.prototype.hasOwnProperty.call(operation, key);
  const aliases = ["type", "action"].filter(hasOwn);
  const hint = aliases.length ? " 操作对象包含 " + aliases.map((key) => "「" + key + "」").join("、") +
    "，请检查字段名。操作类型字段必须是「op」。" : "";
  if (!hasOwn("op")) throw new Error("缺少操作类型字段「op」。" + hint);

  const { op } = operation;
  if (typeof op !== "string" || !Object.prototype.hasOwnProperty.call(operations, op)) {
    throw new Error("不支持的操作类型「op」，实际收到 " + JSON.stringify(op) +
      "。支持的操作：" + Object.keys(operations).join("、") + "。" + hint);
  }
  if (aliases.length) throw new Error("包含不支持的操作字段。" + hint);
  return op;
}

function object(value: unknown) {
  const record = asRecord(value);
  if (value !== record) throw new Error("需要 JSON 对象。");
  return record;
}
function text(value: unknown, name: string) {
  if (typeof value !== "string" || !value.trim()) throw new Error(name + "需要非空文本。");
  return value;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("需要按顺序提供引用数组。");
  return value;
}
function only(values: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(values).some((key) => !keys.includes(key))) throw new Error("包含不支持的字段或操作参数。");
  return values;
}
function changeText(source: string, operation: Record<string, unknown>) {
  const { before, after, start } = operation;
  if (typeof before !== "string" || !before || typeof after !== "string") throw new Error("局部修改需要原文片段及替换文本。");
  const offset = start === undefined ? source.indexOf(before) : start;
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 ||
      source.slice(offset, offset + before.length) !== before ||
      start === undefined && source.indexOf(before, offset + 1) !== -1) throw new Error("原文片段无法唯一定位或已变化。");
  return source.slice(0, offset) + after + source.slice(offset + before.length);
}
function replace<T extends { id: string }>(items: T[], item: T) {
  return items.map((current) => current.id === item.id ? item : current);
}

function fieldPatch(value: unknown) {
  const fields = only(object(value), fieldKeys);
  if (fields.constraints !== undefined) only(object(fields.constraints), ["min", "max", "allowEmpty", "choices"]);
  if (fields.valueSource !== undefined && fields.valueSource !== "output" && fields.valueSource !== "manual" ||
    fields.updateRule !== undefined && fields.updateRule !== "replace" && fields.updateRule !== "keep-on-empty") {
    throw new Error("值来源或更新规则无效。");
  }
  return fields as Partial<OutputField>;
}

function verifyNewReferences(before: ProtocolWorkspace, after: ProtocolWorkspace) {
  const protocols = new Set(after.protocols.map(({ id }) => id));
  const books = new Set(after.books.map(({ id }) => id));
  const scripts = new Set(after.library.entries.map(({ id }) => id));
  const groups = new Set(after.library.groups.map(({ id }) => id));
  const requireReferences = (target: Set<string>, next: string[] = [], previous: string[] = []) => {
    for (const id of next) if (!target.has(id) && !previous.includes(id)) {
      throw new Error("计划末尾存在新增的失效关联：" + id + "。");
    }
  };
  for (const book of after.books) {
    const previous = before.books.find(({ id }) => id === book.id);
    if (previous === book) continue;
    for (const entry of book.entries) {
      requireReferences(protocols, entry.outputProtocolIds,
        previous?.entries.find(({ id }) => id === entry.id)?.outputProtocolIds);
    }
  }
  for (const group of after.library.groups) requireReferences(protocols, group.outputProtocolIds,
    before.library.groups.find(({ id }) => id === group.id)?.outputProtocolIds);
  for (const card of after.cards) {
    const previous = before.cards.find(({ id }) => id === card.id)?.rpResources;
    const rp = card.rpResources;
    requireReferences(protocols, rp?.protocolIds, previous?.protocolIds);
    requireReferences(books, rp?.worldBookIds, previous?.worldBookIds);
    for (const kind of ["script", "group"] as const) {
      const ids = (refs: RegexAssociation[] = []) => refs.filter((ref) => ref.kind === kind).map(({ id }) => id);
      requireReferences(kind === "script" ? scripts : groups, ids(rp?.regex), ids(previous?.regex));
    }
  }
}

export function planProtocolOperations(response: Record<string, unknown>, before: ProtocolWorkspace,
  authorized?: ReadonlySet<string>, authorizationReview = false, readable?: ReadonlySet<string>): ProtocolPlan {
  let { protocols, books, library, cards } = before;
  const errors: string[] = [];
  const temps = new Map<string, { kind: ResourceKind; id: string }>();
  const created = new Set<string>();
  const missing = new Map<string, Set<string>>();
  let currentOperation = "";
  let requiresBody = false;
  const touchedProtocols = new Set<string>();
  const touchedBindings = new Set<string>();
  const find = <T extends { id: string }>(items: T[], id: string) => {
    const item = items.find((part) => part.id === id);
    if (!item) throw new Error("资源或字段 ID 失效：" + id + "。");
    return item;
  };
  const resolve = (kind: ResourceKind, value: unknown) => {
    const temp = typeof value === "string" ? undefined : temps.get(text(only(object(value), ["tempId"]).tempId, "临时标识"));
    const id = typeof value === "string" ? value : temp?.kind === kind ? temp.id : undefined;
    if (!id) throw new Error("无效的资源引用：" + JSON.stringify(value) + "。");
    return id;
  };
  const allow = (kind: ResourceKind, id: string, parentId?: string) => {
    const key = parentId === undefined ? resourceKey(kind, id) : resourceKey(kind, parentId, id);
    const cardKey = kind === "field" && parentId ? resourceKey("card", parentId) : undefined;
    const editAllowed = !authorized || authorized.has(key) || !!cardKey && authorized.has(cardKey);
    const readAllowed = !requiresBody || !readable || readable.has(key) || !!cardKey && readable.has(cardKey);
    if (created.has(key) || editAllowed && readAllowed) return;
    if (!authorizationReview) throw new Error("资源未选为本次创作目标：" + id + "。");
    const changes = missing.get(key) ?? new Set();
    changes.add(currentOperation);
    missing.set(key, changes);
  };
  const register = (kind: ResourceKind, id: string, value?: unknown, parentId?: string) => {
    if (value !== undefined) {
      const name = text(value, "临时标识");
      if (temps.has(name)) throw new Error("重复使用临时标识 " + name + "。");
      temps.set(name, { kind, id });
    }
    created.add(parentId === undefined ? resourceKey(kind, id) : resourceKey(kind, parentId, id));
  };
  const unique = <T,>(values: T[]) => {
    if (new Set(values).size !== values.length) throw new Error("引用列表中存在重复值。");
    return values;
  };
  const protocolRefs = (value: unknown) => unique(list(value).map((ref) => find(protocols, resolve("protocol", ref)).id));
  const regexRefs = (value: unknown): RegexAssociation[] => {
    const refs = list(value).map((raw): RegexAssociation => {
      const { kind, id } = only(object(raw), ["kind", "id"]);
      if (kind === "script") return { kind, id: find(library.entries, resolve(kind, id)).id };
      if (kind === "group") return { kind, id: find(library.groups, resolve(kind, id)).id };
      throw new Error("角色卡设计关联需要 script 或 group。");
    });
    unique(refs.map(({ kind, id }) => resourceKey(kind, id)));
    return refs;
  };
  const runRegexOperations = (operation: Record<string, unknown>) => {
    const previous = library;
    const plan = planRegexOperations({ operations: [operation] }, library, { id: "", scope: "any" });
    if (plan.invalid) throw new Error(plan.rows.find(({ error }) => error)?.error || "正则操作校验失败。");
    library = {
      ...plan.after,
      entries: plan.after.entries.length === previous.entries.length &&
        plan.after.entries.every((entry, index) => entry === previous.entries[index]) ? previous.entries : plan.after.entries,
      groups: plan.after.groups.length === previous.groups.length &&
        plan.after.groups.every((group, index) => group === previous.groups[index]) ? previous.groups : plan.after.groups,
    };
  };
  const setBindings = (id: string, protocolBindings: RegexProtocolBinding[]) => {
    const entry = find(library.entries, id);
    library = { ...library, entries: replace(library.entries, { ...entry, protocolBindings }) };
    touchedBindings.add(id);
  };

  function apply(operation: Record<string, unknown>, op: string) {
    const { id: ref, tempId, fields } = operation;
    only(operation, ["op", ...operations[op]]);
    if (op === "create_protocol" || op === "update_protocol" || op === "delete_protocol" ||
        op === "add_field" || op === "update_field" || op === "remove_field" || op === "order_fields") {
      const creating = op === "create_protocol";
      const protocol = creating ? newProtocol() : find(protocols, resolve("protocol", ref));
      if (!creating) allow("protocol", protocol.id);
      if (op === "delete_protocol") {
        protocols = protocols.filter(({ id }) => id !== protocol.id);
        touchedProtocols.add(protocol.id);
        return;
      }
      let next = protocol;
      if (op === "create_protocol" || op === "update_protocol") {
        next = { ...protocol, ...only(object(fields), protocolKeys) };
        if (creating) register("protocol", next.id, tempId);
      } else if (op === "add_field") {
        next = { ...protocol, fields: [...protocol.fields, { ...newOutputField(), ...fieldPatch(fields) }] };
      } else if (op === "order_fields") {
        const order = unique(list(operation.fieldIds).map((fieldId) => find(protocol.fields, text(fieldId, "字段 ID"))));
        if (order.length !== protocol.fields.length) throw new Error("排序需要协议中所有字段的稳定 ID。");
        next = { ...protocol, fields: order };
      } else {
        const field = find(protocol.fields, text(operation.fieldId, "字段 ID"));
        next = { ...protocol, fields: op === "remove_field" ? protocol.fields.filter(({ id }) => id !== field.id)
          : replace(protocol.fields, { ...field, ...fieldPatch(fields) }) };
      }
      protocols = creating ? [...protocols, next] : replace(protocols, next);
      touchedProtocols.add(next.id);
      return;
    }

    if (op === "create_book") {
      const book = { ...newWorldBook(), name: text(operation.name, "世界书名称") };
      register("book", book.id, tempId);
      books = [...books, book];
      return;
    }
    if (["create_entry", "update_entry", "patch_entry", "append_entry", "delete_entry", "entry_protocols"].includes(op)) {
      const book = find(books, resolve("book", operation.bookId));
      const entry = op === "create_entry" ? undefined : find(book.entries, resolve("entry", ref));
      if (!entry) allow("book", book.id);
      if (entry) allow("entry", entry.id, book.id);
      if (entry && op === "entry_protocols") {
        books = replace(books, { ...book, entries: replace(book.entries, { ...entry, outputProtocolIds: protocolRefs(operation.protocolIds) }) });
        return;
      }
      let raw = { op, ...(entry ? { id: entry.id } : {}), ...(fields === undefined ? {} : { fields }),
        ...(operation.folderId === undefined ? {} : { folderId: operation.folderId }) };
      if (entry && (op === "patch_entry" || op === "append_entry")) {
        const content = op === "patch_entry" ? changeText(entry.content, operation)
          : [entry.content, text(operation.text, "附加规则")].filter(Boolean).join("\n\n");
        raw = { ...raw, op: "update_entry", fields: { content } };
      }
      if (entry && op === "update_entry" && Object.prototype.hasOwnProperty.call(object(fields), "content")) {
        throw new Error("修改现有正文须引用局部原文或追加规则。");
      }
      const plan = planWorldBookOperations({ bookId: book.id, operations: [raw] }, book, book, normalizeWorldBookAuthoring());
      if (plan.failed) throw new Error(plan.rows.find(({ status }) => status === "failed")?.detail || "世界书条目校验失败。");
      const added = !entry ? plan.after.entries[plan.after.entries.length - 1] : undefined;
      if (added) {
        register("entry", added.id, tempId, book.id);
        if (operation.protocolIds !== undefined) {
          books = replace(books, { ...plan.after, entries: replace(plan.after.entries, {
            ...added, outputProtocolIds: protocolRefs(operation.protocolIds),
          }) });
          return;
        }
      }
      books = replace(books, plan.after);
      return;
    }

    if (op === "card_rp" || op === "patch_card") {
      const card = find(cards, resolve("card", ref));
      if (op === "patch_card") {
        const field = CHARACTER_TEXT_FIELDS.find((name) => name === operation.field);
        if (!field) throw new Error("需要明确的角色卡文本字段。");
        if (authorized?.has(resourceKey("field", card.id, field)) || readable && !readable.has(resourceKey("card", card.id))) {
          allow("field", field, card.id);
        } else {
          allow("card", card.id);
        }
        cards = replace(cards, { ...card, [field]: changeText(card[field], operation) });
      } else {
        allow("card", card.id);
        const prev = card.rpResources ?? { protocolIds: [], worldBookIds: [], regex: [] };
        cards = replace(cards, { ...card, rpResources: {
          protocolIds: operation.protocolIds === undefined ? prev.protocolIds : protocolRefs(operation.protocolIds),
          worldBookIds: operation.worldBookIds === undefined ? prev.worldBookIds : unique(list(operation.worldBookIds)
            .map((value) => find(books, resolve("book", value)).id)),
          regex: operation.regex === undefined ? prev.regex : regexRefs(operation.regex),
        } });
      }
      return;
    }

    if (op === "create_group" || op === "set_group_members" || op === "group_protocols") {
      const group = op === "create_group" ? undefined : find(library.groups, resolve("group", ref));
      if (group) allow("group", group.id);
      if (op !== "group_protocols") {
        const scriptIds = list(operation.scriptIds).map((value) => find(library.entries, resolve("script", value)).id);
        runRegexOperations(group ? { op, id: group.id, scriptIds } : { op, name: operation.name, scriptIds });
      }
      const target = group ?? library.groups[library.groups.length - 1]!;
      if (!group) register("group", target.id, tempId);
      if (operation.protocolIds !== undefined || op === "group_protocols") library = { ...library,
        groups: replace(library.groups, { ...target, outputProtocolIds: protocolRefs(operation.protocolIds) }) };
      return;
    }

    const script = op === "create_script" || op === "generate_regex" && ref === undefined
      ? undefined : find(library.entries, resolve("script", ref));
    if (script) allow("script", script.id);
    if (op === "generate_regex") {
      const protocol = find(protocols, resolve("protocol", operation.protocolId));
      if (operation.compatible !== undefined && typeof operation.compatible !== "boolean") throw new Error("兼容选项需要布尔值。");
      const { findRegex, binding } = compileProtocol(protocol, operation.compatible !== false);
      const overrides = fields === undefined ? {} : only(object(fields), regexFields.filter((key) => key !== "findRegex"));
      if (script) {
        if (tempId !== undefined || operation.folderId !== undefined) throw new Error("更新识别式只接受既有 ID 和脚本字段。");
        runRegexOperations({ op: "update_script", id: script.id, fields: { ...overrides, findRegex } });
      } else {
        runRegexOperations({ op: "create_script", folderId: operation.folderId, fields: {
          scriptName: protocol.name + " · 识别", replaceString: "$0", trimStrings: [], placement: [2],
          disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: false, substituteRegex: 0,
          minDepth: null, maxDepth: null, ...overrides, findRegex,
        } });
      }
      const target = script ?? library.entries[library.entries.length - 1]!;
      if (!script) register("script", target.id, tempId);
      setBindings(target.id, [...(script?.protocolBindings ?? []).filter(({ protocolId }) => protocolId !== protocol.id), binding]);
    } else if (op === "script_protocols") {
      const raw = list(operation.bindings).map((item) => {
        const binding = only(object(item), ["protocolId", "captures", "acceptAliases"]);
        if (binding.acceptAliases !== undefined && typeof binding.acceptAliases !== "boolean") throw new Error("兼容选项需要布尔值。");
        const protocol = find(protocols, resolve("protocol", binding.protocolId));
        const captures = list(binding.captures).map((capture) => {
          const row = only(object(capture), ["fieldId", "group"]);
          return { ...row, fieldId: find(protocol.fields, text(row.fieldId, "字段 ID")).id };
        });
        unique(captures.map(({ fieldId }) => fieldId));
        return { protocolId: protocol.id, captures, acceptAliases: binding.acceptAliases };
      });
      const bindings = readBindings(raw) ?? [];
      if (bindings.length !== raw.length || bindings.some((row, index) => row.captures.length !== raw[index].captures.length)) {
        throw new Error("协议捕获映射无效或重复。");
      }
      setBindings(script!.id, bindings);
    } else {
      const { tempId: _temp, id: _ref, ...raw } = operation;
      runRegexOperations(script ? { ...raw, id: script.id } : raw);
      if (op === "create_script") register("script", library.entries[library.entries.length - 1]!.id, tempId);
    }
  }

  try {
    only(response, ["summary", "operations"]);
    if (response.summary !== undefined && typeof response.summary !== "string") throw new Error("计划说明需要文本。");
    const items = list(response.operations);
    if (!items.length) throw new Error("计划没有操作。");
    for (const [index, raw] of items.entries()) {
      let op: string | undefined;
      try {
        const operation = object(raw);
        op = operationType(operation);
        currentOperation = op;
        requiresBody = ["patch_text", "patch_entry", "patch_card", "append_entry", "generate_regex"].includes(op) ||
          op === "update_script" && Object.keys(asRecord(operation.fields)).some((key) => key === "replaceString" || key === "findRegex");
        apply(operation, op);
      } catch (error) {
        throw new Error("操作 " + (index + 1) + (op ? "（" + op + "）" : " ") +
          (error instanceof Error ? error.message : String(error)));
      }
    }
    for (const id of touchedProtocols) {
      const protocol = protocols.find((item) => item.id === id);
      if (!protocol) continue;
      if (!readProtocols([protocol]).length) throw new Error("协议字段类型无效：" + protocol.name + "。");
      const problem = protocolError(protocol);
      if (problem) throw new Error(protocol.name + " " + problem);
      const original = before.protocols.find((item) => item.id === id);
      if (original && diffValues(original, protocol).length) protocols = replace(protocols,
        { ...protocol, revision: original.revision + 1, updatedAt: Date.now() });
    }
    for (const { id, protocolBindings } of library.entries) {
      if (!touchedBindings.has(id)) continue;
      for (const binding of protocolBindings ?? []) {
        const protocol = find(protocols, binding.protocolId);
        for (const mapping of binding.captures) find(protocol.fields, mapping.fieldId);
      }
    }
    verifyNewReferences(before, { ...before, protocols, books, library, cards });
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  const preview = errors.length ? before : { ...before, protocols, books, library, cards };
  const rows = planChanges(before, preview);
  const authorization = errors.length ? [] : [...missing].map(([key, operations]) => ({ key, operations: [...operations] }));
  const createdKeys = rows.flatMap(({ kind, id, parentId, deleted }) => {
    const key = kind === "entry" ? resourceKey(kind, parentId!, id) : resourceKey(kind, id);
    return !deleted && created.has(key) ? [key] : [];
  });
  const destructive = rows.some((row) => row.deleted || row.kind === "protocol" &&
    row.changes.some(({ path, before: old, after: next }) => path.startsWith("fields.") && old !== undefined && next === undefined));
  return { before, after: authorization.length ? before : preview, rows, errors, authorization, createdKeys, summary: typeof response.summary === "string" ? response.summary : "", destructive };
}

function diffValues(before: unknown, after: unknown, path = ""): PlanChange[] {
  if (Object.is(before, after)) return [];
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length &&
    before.every((item, index) => !diffValues(item, after[index]).length)) return [];
  const old = asRecord(before), next = asRecord(after);
  if (before === old && after === next || !path && (before === old || after === next)) {
    return [...new Set([...Object.keys(old), ...Object.keys(next)])].flatMap((key) =>
      diffValues(old[key], next[key], path ? path + "." + key : key));
  }
  return [{ path, before, after }];
}

export function planChanges(before: ProtocolWorkspace, after: ProtocolWorkspace) {
  const rows: PlanResource[] = [];
  function collect<T extends { id: string }>(kind: PlanResource["kind"], oldItems: T[], newItems: T[],
    name: (item: T) => string, fields: (item: T) => unknown = (item) => item, parentId?: string) {
    if (oldItems === newItems) return;
    const previous = new Map(oldItems.map((item) => [item.id, item]));
    const next = new Map(newItems.map((item) => [item.id, item]));
    for (const id of new Set([...previous.keys(), ...next.keys()])) {
      const old = previous.get(id);
      const item = next.get(id);
      if (old === item) continue;
      const changes = diffValues(old && fields(old), item && fields(item));
      if (changes.length) rows.push({ kind, id, parentId, name: name((item ?? old)!), changes, deleted: !item });
    }
  }
  collect("protocol", before.protocols, after.protocols, (item) => item.name, ({ fields, ...item }) => ({
    ...item, fieldOrder: fields.map(({ id }) => id), fields: Object.fromEntries(fields.map((field) => [field.id, field])),
  }));
  collect("book", before.books, after.books, (item) => item.name, ({ entries: _entries, ...item }) => item);
  const oldBooks = new Map(before.books.map((book) => [book.id, book]));
  for (const book of after.books) collect("entry", oldBooks.get(book.id)?.entries ?? [], book.entries,
    (item) => book.name + " / " + item.name, undefined, book.id);
  collect("script", before.library.entries, after.library.entries, (item) => item.script.scriptName);
  collect("group", before.library.groups, after.library.groups, (item) => item.name);
  collect("card", before.cards, after.cards, (item) => item.name);
  return rows;
}

export const sameProtocolWorkspace = (a: ProtocolWorkspace, b: ProtocolWorkspace) =>
  a.protocols === b.protocols && a.books === b.books && a.library === b.library && a.cards === b.cards && a.links === b.links && a.presets === b.presets;
