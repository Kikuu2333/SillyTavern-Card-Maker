import { memo, useEffect, useMemo, useRef, useState } from "react";
import { currentRevision, type ArtAsset, type ArtRevision, type ArtSource } from "./model";
import { artPlaceholder, loadArtImage } from "./remote";
import { artRepository } from "./storage";
import { deriveSvg, SVG_POLICY } from "./svg";

const derived = new Map<string, { result: Promise<string | null>; bytes: number }>();
const CACHE_ENTRIES = 120;
const CACHE_BYTES = 12 * 1024 ** 2;
let cacheBytes = 0;
const waiting: Array<() => void> = [];
let scheduled = false;

// DOMParser lives on the main thread. Yield between visible thumbnails so a scroll
// that exposes a full row doesn't start all of its XML work in one frame.
function deriveDuringFrame(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  return new Promise((resolve, reject) => {
    waiting.push(() => {
      try { resolve(deriveSvg(bytes).preview); }
      catch (error) { reject(error); }
    });
    if (!scheduled) { scheduled = true; requestAnimationFrame(drain); }
  });
}
function drain() {
  const began = performance.now();
  do { waiting.shift()?.(); } while (waiting.length && performance.now() - began < 7);
  if (waiting.length) requestAnimationFrame(drain);
  else scheduled = false;
}
function trimDerived() {
  while (derived.size > CACHE_ENTRIES || cacheBytes > CACHE_BYTES) {
    const oldest = derived.keys().next().value!;
    cacheBytes -= derived.get(oldest)!.bytes;
    derived.delete(oldest);
  }
}
function getPreview(source: Extract<ArtSource, { type: "svg" }>) {
  const key = SVG_POLICY + "/" + source.hash;
  const cached = derived.get(key);
  if (cached) {
    derived.delete(key);
    derived.set(key, cached);
    return cached.result;
  }
  const result = artRepository.readBlob(source.hash, source.bytes).then(async (blob) =>
    deriveDuringFrame(new Uint8Array(await blob.arrayBuffer())));
  const entry = { result, bytes: 0 };
  derived.set(key, entry);
  trimDerived();
  void result.then((svg) => {
    if (derived.get(key) !== entry) return;
    entry.bytes = (svg?.length ?? 0) * 2;
    cacheBytes += entry.bytes;
    trimDerived();
  }, () => { if (derived.get(key) === entry) derived.delete(key); });
  return result;
}

function objectUrlFromSvg(svg: string) {
  return URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
}

export const ArtThumbnail = memo(function ArtThumbnail({ asset }: { asset: ArtAsset }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = anchor.current!;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: "120px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return <div ref={anchor} className="h-28 overflow-hidden rounded bg-panel-2">
    {visible && <ArtPreview asset={asset} />}
  </div>;
});

export function ArtPreview({ asset, revision = currentRevision(asset), enlarged = false }: {
  asset: ArtAsset; revision?: ArtRevision; enlarged?: boolean;
}) {
  const source = revision.source;
  const placeholder = useMemo(() => source.type === "remote-image" ? artPlaceholder(asset.meta) : null, [asset.meta, source.type]);
  const key = source.type === "svg" ? source.hash : source.url ?? "";
  const [image, setImage] = useState<{ key: string; url: string }>();
  const [remote, setRemote] = useState<{ key: string; url: string }>();
  const [error, setError] = useState<{ key: string; message: string }>();
  const [loading, setLoading] = useState<string>();
  const [background, setBackground] = useState("grid");
  const [zoom, setZoom] = useState(100);
  const pending = useRef<AbortController | null>(null);
  const downloaded = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    let url: string | undefined;
    const show = (svg: string | null) => {
      if (!active) return;
      if (!svg) { setError({ key, message: "此 SVG 的静态预览已停用。请查看诊断。" }); return; }
      url = objectUrlFromSvg(svg);
      setImage({ key, url });
    };
    if (placeholder) show(placeholder);
    else if (source.type === "svg") {
      void getPreview(source).then(show, (cause) => {
        if (active) setError({ key, message: String(cause) });
      });
    }
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [key, placeholder, source]);

  useEffect(() => () => {
    pending.current?.abort();
    if (downloaded.current) URL.revokeObjectURL(downloaded.current);
    downloaded.current = null;
  }, [key]);

  async function previewRemote(url: string) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(key);
    setError(undefined);
    try {
      const blob = await loadArtImage(url, controller.signal);
      if (downloaded.current) URL.revokeObjectURL(downloaded.current);
      downloaded.current = URL.createObjectURL(blob);
      setRemote({ key, url: downloaded.current });
    } catch (cause) {
      if (!controller.signal.aborted) setError({ key, message: "真实图片预览失败。 " + String(cause) });
    } finally { if (!controller.signal.aborted) setLoading(undefined); }
  }
  const shown = remote?.key === key && downloaded.current ? remote.url : image?.key === key ? image.url : undefined;
  const failure = error?.key === key ? error.message : undefined;
  return <div className="flex h-full min-h-0 flex-col gap-2">
    {enlarged && <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs">背景 <select className="input" value={background} onChange={(event) => setBackground(event.target.value)}>
        <option value="grid">透明棋盘</option><option value="white">白色</option><option value="black">黑色</option>
      </select></label>
      <label className="flex items-center gap-1 text-xs">缩放 <input aria-label="缩放" type="range" min="25" max="250" step="25"
        value={zoom} onChange={(event) => setZoom(Number(event.target.value))} />{zoom}%</label>
      {source.type === "remote-image" && <button className="btn" type="button" disabled={!source.url || loading === key}
        onClick={() => void previewRemote(source.url!)}>{loading === key ? "正在加载…" : "联网预览真实图片"}</button>}
    </div>}
    <div className={"min-h-0 flex-1 overflow-auto rounded " + (background === "grid" ? "art-checker" : "")}
      style={background === "grid" ? undefined : { backgroundColor: background }}>
      <div className="grid h-full w-full place-items-center" style={enlarged && zoom > 100 ?
        { width: zoom + "%", height: zoom + "%" } : undefined}>
        {shown && <img draggable={false} className="block min-h-0 min-w-0 object-contain"
          style={{ width: enlarged && zoom < 100 ? zoom + "%" : "100%", height: enlarged && zoom < 100 ? zoom + "%" : "100%" }}
          alt={enlarged ? asset.meta.name : ""} src={shown} referrerPolicy="no-referrer"
          onError={() => setError({ key, message: "浏览器无法解码预览图片。" })} />}
        {!shown && failure && <span className="rounded bg-panel p-2 text-center text-xs text-muted">无静态预览</span>}
      </div>
    </div>
    {enlarged && failure && <p role="alert" className="text-xs text-muted">{failure}</p>}
  </div>;
}
