import { isTauri } from "./fileio";

export type BatchContents = string | Uint8Array;

export interface BatchFile {
  name: string;
  fallback: string;
  extension: "json" | "card.png" | "svg";
  contents: () => { data: BatchContents; note?: string } | Promise<{ data: BatchContents; note?: string }>;
}

export interface BatchTarget {
  exists: (filename: string) => Promise<boolean>;
  writeNew: (filename: string, contents: BatchContents) => Promise<void>;
}

export type BatchFileResult = {
  filename: string;
  status: "success" | "failed" | "skipped";
  reason?: string;
};

export async function chooseBatchTarget(): Promise<BatchTarget | null> {
  if (!isTauri()) throw new Error("批量保存到文件夹请使用桌面应用。");
  const { open } = await import("@tauri-apps/plugin-dialog");
  const directory = await open({ directory: true, multiple: false });
  if (typeof directory !== "string") return null;
  const { join } = await import("@tauri-apps/api/path");
  const { exists, writeFile, writeTextFile } = await import("@tauri-apps/plugin-fs");
  return {
    exists: async (filename) => exists(await join(directory, filename)),
    writeNew: async (filename, data) => {
      const path = await join(directory, filename);
      if (typeof data === "string") await writeTextFile(path, data, { createNew: true });
      else await writeFile(path, data, { createNew: true });
    },
  };
}

export function safeStem(name: string, fallback: string): string {
  const clean = name.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
  const stem = [...clean].slice(0, 100).join("").replace(/[. ]+$/, "") || fallback;
  return /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[. ]|$)/i.test(stem) ? "_" + stem : stem;
}

export async function writeBatchFiles(files: readonly BatchFile[], target: BatchTarget): Promise<BatchFileResult[]> {
  const results: BatchFileResult[] = [];
  const allocated = new Set<string>();
  for (const file of files) {
    const stem = safeStem(file.name, file.fallback);
    const extension = "." + file.extension;
    const firstName = stem + extension;
    let filename = firstName;
    const key = () => filename.normalize("NFC").toLowerCase();
    for (let index = 2; allocated.has(key()); index++) filename = stem + " (" + index + ")" + extension;
    allocated.add(key());

    try {
      if (await target.exists(filename)) {
        results.push({ filename, status: "skipped", reason: "目标文件或同名路径已存在。" });
        continue;
      }
      const { data, note } = await file.contents();
      await target.writeNew(filename, data);
      results.push({
        filename, status: "success",
        reason: [filename !== firstName && "本批重名，已追加序号。", note].filter(Boolean).join(" "),
      });
    } catch (error) {
      results.push({ filename, status: "failed", reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
