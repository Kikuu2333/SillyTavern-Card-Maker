import type { WorkspaceConfig } from "../../storage/workspace";

export const DEFAULT_MAX_FILES = 60;
export const DEFAULT_MAX_DEPTH = 2;

const TEXT_EXTENSIONS = new Set([
  "txt", "md", "json", "log", "csv", "yaml", "yml", "toml", "ini", "xml",
  "ts", "js", "py", "rs", "css", "html",
]);

export interface WorkspaceFile {
  relativePath: string;
  path: string;
}

interface DirectoryEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
  isSymlink: boolean;
}

export interface WorkspaceScan {
  files: WorkspaceFile[];
  fileLimitReached: boolean;
  depthLimitReached: boolean;
  failedDirectories: string[];
}

export function scanLimit(value: number | null | undefined, fallback: number, min: number) {
  if (value === null) return Infinity;
  return value !== undefined && Number.isSafeInteger(value) && value >= min ? value : fallback;
}

export async function scanWorkspace(
  config: WorkspaceConfig,
  io: {
    readDir: (path: string) => Promise<DirectoryEntry[]>;
    join: (path: string, name: string) => Promise<string>;
  },
  signal?: AbortSignal,
): Promise<WorkspaceScan> {
  const maxFiles = scanLimit(config.maxFiles, DEFAULT_MAX_FILES, 1);
  const maxDepth = scanLimit(config.maxDepth, DEFAULT_MAX_DEPTH, 0);
  const result: WorkspaceScan = {
    files: [], fileLimitReached: false, depthLimitReached: false, failedDirectories: [],
  };

  const walk = async (path: string, prefix: string, depth: number): Promise<void> => {
    signal?.throwIfAborted();
    let entries: DirectoryEntry[];
    try {
      entries = await io.readDir(path);
    } catch (error) {
      if (!prefix) throw error;
      result.failedDirectories.push(prefix);
      return;
    }
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      signal?.throwIfAborted();
      if (entry.isSymlink) continue;
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory) {
        if (depth >= maxDepth) {
          result.depthLimitReached = true;
          continue;
        }
        await walk(await io.join(path, entry.name), relativePath, depth + 1);
        if (result.fileLimitReached) return;
      } else if (entry.isFile && TEXT_EXTENSIONS.has(entry.name.split(".").pop()?.toLowerCase() ?? "")) {
        if (result.files.length === maxFiles) {
          result.fileLimitReached = true;
          return;
        }
        result.files.push({ relativePath, path: await io.join(path, entry.name) });
      }
    }
  };

  await walk(config.path, "", 0);
  return result;
}

export function resolveWorkspaceSelection(config: WorkspaceConfig, scan: WorkspaceScan) {
  if (config.selectionVersion === 1) {
    return { paths: config.included, unresolved: config.unresolvedLegacy ?? [] };
  }

  const complete = !scan.fileLimitReached && !scan.depthLimitReached && !scan.failedDirectories.length;
  const byName = new Map<string, string[]>();
  for (const { relativePath } of scan.files) {
    const name = relativePath.split("/").pop()!;
    const matches = byName.get(name) ?? [];
    matches.push(relativePath);
    byName.set(name, matches);
  }

  const paths = new Set<string>();
  const unresolved: string[] = [];
  for (const saved of config.included) {
    const relativePath = saved.replace(/\\/g, "/");
    if (relativePath.includes("/")) {
      paths.add(relativePath);
      continue;
    }
    const matches = byName.get(saved);
    if (complete && matches?.length === 1) paths.add(matches[0]);
    else unresolved.push(saved);
  }
  return { paths: [...paths], unresolved };
}

export function formatWorkspaceContext(files: { relativePath: string; text: string }[]): string {
  if (!files.length) return "";
  return "\n\n【工作区文件】\n" +
    files.map(({ relativePath, text }) => `文件 ${relativePath}：\n${text}`).join("\n\n");
}
