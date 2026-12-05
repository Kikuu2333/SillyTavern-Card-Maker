import { useWorkspace } from "../storage/workspaceContext";
import { useCharacterCtx } from "../features/character/characterContext";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import { usePresetCtx } from "../features/preset/presetContext";
import type { FeatureKey } from "../ai/types";

function timeAgo(ts: number): string {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

/**
 * 存档页：三个功能的生成前快照（每功能最近 5 份，重启保留），一键恢复。
 */
export default function ArchivePage() {
  const { snapshotsOf, removeSnapshot } = useWorkspace();
  const character = useCharacterCtx();
  const worldbook = useWorldBookCtx();
  const preset = usePresetCtx();

  const groups: {
    feature: FeatureKey;
    title: string;
    restore: (data: unknown) => void;
  }[] = [
    { feature: "character", title: "角色卡", restore: character.restoreSnapshot },
    { feature: "worldbook", title: "世界书", restore: worldbook.restoreSnapshot },
    { feature: "preset", title: "预设", restore: preset.restoreSnapshot },
  ];

  const total = groups.reduce((n, g) => n + snapshotsOf(g.feature).length, 0);

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl p-6">
        <h1 className="text-base font-semibold">存档</h1>
        <p className="mt-1 text-xs leading-5 text-muted">
          每个对象自动/手动各保留最新一份存档：正式生成前自动保存；页面工具栏「💾 存档」可手动保存。
          恢复会把快照内容写回对应对象。世界书存档包含文件夹和显示顺序，也可恢复已删除的世界书。
        </p>

        {total === 0 && (
          <div className="card mt-6 p-8 text-center text-sm text-muted">
            还没有存档。去任意功能页点「正式生成」，生成前的内容会自动存档到这里。
          </div>
        )}

        <div className="mt-5 space-y-6 pb-10">
          {groups.map((g) => {
            const snaps = snapshotsOf(g.feature);
            if (snaps.length === 0) return null;
            return (
              <div key={g.feature}>
                <div className="mb-2 text-sm font-semibold">
                  {g.title}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {snaps.length} 份
                  </span>
                </div>
                <div className="space-y-2">
                  {snaps.map((s) => (
                    <div
                      key={s.id}
                      className="card flex items-center gap-3 px-4 py-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm">
                          {s.kind === "manual" ? "💾 " : "⏱ "}
                          {s.label}
                        </div>
                        <div className="text-xs text-muted">
                          {timeAgo(s.at)} · {s.kind === "manual" ? "手动存档" : "自动存档"}
                        </div>
                      </div>
                      <button
                        className="btn btn-primary"
                        onClick={() => {
                          if (g.feature !== "worldbook" || window.confirm("恢复世界书存档？已有的同一本世界书将被存档内容替换。")) {
                            g.restore(s.data);
                          }
                        }}
                        title="把此快照写回对应对象"
                      >
                        恢复
                      </button>
                      <button
                        className="btn text-danger"
                        onClick={() => removeSnapshot(g.feature, s.id)}
                        title="删除此存档"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
