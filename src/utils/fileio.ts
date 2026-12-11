/**
 * 文件导入 / 导出封装。
 * Tauri 环境：原生对话框 + fs 插件；浏览器（pnpm dev 调试）：input / Blob 下载。
 */

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** WebView 文件选择器只授予对本次选中文件的读取访问。 */
export function pickLocalFile(extensions: string[]): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = extensions.map((extension) => "." + extension).join(",");
    input.oncancel = () => resolve(null);
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/** 让用户选择一个文本文件并读取内容；取消返回 null。extensions 传空数组表示任意文件 */
export async function importTextFile(
  extensions: string[],
): Promise<{ name: string; text: string } | null> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { readTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await open({
      multiple: false,
      filters:
        extensions.length > 0
          ? [{ name: "文本文件", extensions }, { name: "所有文件", extensions: ["*"] }]
          : [{ name: "所有文件", extensions: ["*"] }],
    });
    if (typeof path !== "string") return null;
    const text = await readTextFile(path);
    const name = path.split(/[\\/]/).pop() ?? "file.txt";
    return { name, text };
  }

  // 浏览器回退
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    if (extensions.length > 0)
      input.accept = extensions.map((e) => "." + e).join(",");
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () =>
        resolve({ name: file.name, text: String(reader.result ?? "") });
      reader.onerror = () => reject(reader.error ?? new Error(`无法读取「${file.name}」`));
      reader.readAsText(file, "utf-8");
    };
    input.click();
  });
}

/** 让用户选择保存位置并写入二进制；返回是否成功 */
export async function exportBinaryFile(
  defaultName: string,
  data: Uint8Array,
  createNew = false,
  extensions: string[] = ["png"],
): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: extensions.join(", ").toUpperCase(), extensions }],
    });
    if (typeof path !== "string") return false;
    await writeFile(path, data, { createNew });
    return true;
  }
  const blob = new Blob([data as BlobPart], { type: "image/png" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}

/** 文本类扩展名白名单（目录模式下只读这些） */
const TEXT_EXTS = [
  "txt", "md", "json", "log", "csv", "yaml", "yml", "toml", "ini", "xml", "ts", "js",
  "py", "rs", "css", "html", "srt",
];

/**
 * 选择文件或文件夹，读取其中的文本内容（文件模式下单个；文件夹模式读取
 * 一层内的文本文件，最多 10 个）。取消返回 null。
 */
export async function importTextSources(): Promise<
  { name: string; text: string }[] | null
> {
  if (isTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const { readTextFile, readDir } = await import("@tauri-apps/plugin-fs");
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "所有文件", extensions: ["*"] }],
    });
    if (typeof picked !== "string") return null;
    // 判断是否目录：无扩展名时尝试 readDir，失败则按文件读
    const ext = picked.split(".").pop()?.toLowerCase() ?? "";
    if (TEXT_EXTS.includes(ext)) {
      return [{ name: picked.split(/[\\/]/).pop() ?? "file", text: await readTextFile(picked) }];
    }
    try {
      const entries = await readDir(picked);
      const files = entries
        .filter((e) => e.isFile && !e.isSymlink)
        .map((e) => e.name)
        .filter((n) => TEXT_EXTS.includes(n.split(".").pop()?.toLowerCase() ?? ""))
        .slice(0, 10);
      if (files.length === 0) return [];
      const out: { name: string; text: string }[] = [];
      for (const n of files) {
        const sep = picked.endsWith("/") || picked.endsWith("\\") ? "" : "\\";
        out.push({ name: n, text: await readTextFile(picked + sep + n) });
      }
      return out;
    } catch {
      // 不是目录，按单文件读
      return [
        { name: picked.split(/[\\/]/).pop() ?? "file", text: await readTextFile(picked) },
      ];
    }
  }
  // 浏览器：仅单文件
  const one = await importTextFile([]);
  return one ? [one] : null;
}

/** 让用户选择保存位置并写入文本；返回是否成功 */
export async function exportTextFile(
  defaultName: string,
  text: string,
  extensions: string[] = ["json"],
  createNew = false,
): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({
      defaultPath: defaultName,
      filters: [{ name: "JSON", extensions }],
    });
    if (typeof path !== "string") return false;
    await writeTextFile(path, text, { createNew });
    return true;
  }

  // 浏览器回退：触发下载
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = defaultName;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
