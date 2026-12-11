import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = await mkdtemp(join(tmpdir(), "stcm-single-file-"));
const filename = join(directory, "workspace.json");
const unit = 256 * 1024;
const prefix = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 30"><path d="M0 0L60 30"/><!-- ';
const suffix = " --></svg>";
const format = (duration) => Number(duration.toFixed(1));
try {
  const measurements = [];
  for (const size of [1, 10, 50, 100]) {
    const assets = Array.from({ length: size * 4 }, (_, index) => {
      const marker = prefix + index + " ";
      return Buffer.from(marker + "a".repeat(unit - marker.length - suffix.length) + suffix).toString("base64");
    });
    const start = performance.now();
    const serialized = JSON.stringify({ assets, name: "新名称" });
    const encoded = performance.now();
    await writeFile(filename + ".tmp", serialized, { flush: true });
    await rename(filename + ".tmp", filename);
    const written = performance.now();
    const readBack = JSON.parse(await readFile(filename, "utf8"));
    if (readBack.assets.length !== size * 4) throw Error("Asset count mismatch");
    measurements.push({ size, jsonBytes: Buffer.byteLength(serialized), serializationMs: format(encoded - start),
      atomicWriteMs: format(written - encoded), readParseMs: format(performance.now() - written),
      rssMiB: format(process.memoryUsage().rss / 1024 ** 2) });
  }
  console.log(JSON.stringify(measurements));
} finally {
  await rm(directory, { recursive: true, force: true });
}
