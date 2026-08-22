import { useWorkspace } from "../storage/workspaceContext";
import type { FeatureKey } from "../ai/types";

function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

/** 生成历史（快照）面板：查看并恢复最近 5 次正式生成前的内容 */
export default function SnapshotMenu({
  feature,
  onRestore,
  onClose,
}: {
  feature: FeatureKey;
  onRestore: (data: unknown) => void;
  onClose: () => void;
}) {
  const { snapshotsOf, removeSnapshot } = useWorkspace();
  const snaps = snapshotsOf(feature);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        className="card flex max-h-[70vh] w-full max-w-md flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
          <span className="text-sm font-semibold">🕘 生成历史</span>
          <span className="text-xs text-muted">最近 5 次正式生成前的快照（重启保留）</span>
          <div className="flex-1" />
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
          {snaps.length === 0 && (
            <p className="py-8 text-center text-sm text-muted">
              还没有快照。每次「正式生成」前会自动保存当前内容。
            </p>
          )}
          {snaps.map((s) => (
            <div
              key={s.id}
              className="flex items-center gap-2 rounded-md border border-border px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{s.label}</div>
                <div className="text-xs text-muted">{timeAgo(s.at)}</div>
              </div>
              <button
                className="btn btn-primary"
                onClick={() => {
                  onRestore(s.data);
                  onClose();
                }}
              >
                恢复
              </button>
              <button
                className="btn text-danger"
                onClick={() => removeSnapshot(feature, s.id)}
                title="删除此快照"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
