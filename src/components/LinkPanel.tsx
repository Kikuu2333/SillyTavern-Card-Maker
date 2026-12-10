import { ResourceTree } from "./ResourceTree";
import { resourceNodeId } from "./resourceTreeData";
import { useWorkspace } from "../storage/workspaceContext";
import type { LinkRef } from "../storage/workspace";
import { useCharacterCtx } from "../features/character/characterContext";
import { useWorldBookCtx } from "../features/worldbook/worldbookContext";
import { usePresetCtx } from "../features/preset/presetContext";

/**
 * 跨页面联动绑定面板：把当前角色卡/世界书/预设与其他对象绑定，
 * 绑定后聊天修改时自动注入关联内容概要，保持设定一致。
 */
export default function LinkPanel({
  self,
  selfLabel,
  onClose,
}: {
  self: LinkRef;
  selfLabel: string;
  onClose: () => void;
}) {
  const { links, saveLinks, isLinked } = useWorkspace();
  const character = useCharacterCtx();
  const worldbook = useWorldBookCtx();
  const preset = usePresetCtx();

  const allGroups: {
    kind: LinkRef["kind"];
    label: string;
    items: { id: string; label: string }[];
  }[] = [
    {
      kind: "character",
      label: "角色卡",
      items: (character.cards ?? []).map((c, i) => ({
        id: c.id,
        label: c.name.trim() || `未命名角色 ${i + 1}`,
      })),
    },
    {
      kind: "worldbook",
      label: "世界书",
      items: (worldbook.books ?? []).map((b, i) => ({
        id: b.id,
        label: (b.name.trim() || `未命名世界书 ${i + 1}`) + `（${b.entries.length} 条）`,
      })),
    },
    {
      kind: "preset",
      label: "预设",
      items: (preset.presets ?? []).map((p, i) => ({
        id: p.id,
        label: p.name.trim() || `未命名预设 ${i + 1}`,
      })),
    },
  ];
  const groups = allGroups.filter((g) => g.kind !== self.kind);

  const linkedCount = links.filter(
    (l) => (l.a.id === self.id && l.a.kind === self.kind) || (l.b.id === self.id && l.b.kind === self.kind),
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6"
      onClick={onClose}
    >
      <div
        className="card flex max-h-[75vh] w-full max-w-md flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex h-11 shrink-0 items-center gap-2 border-b border-border px-4">
          <span className="text-sm font-semibold">🔗 联动绑定</span>
          <span className="truncate text-xs text-muted">当前：{selfLabel}（已绑定 {linkedCount} 项）</span>
          <div className="flex-1" />
          <button className="btn" onClick={onClose}>
            关闭
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <p className="text-xs leading-5 text-muted">
            勾选要联动的对象后，在该对象的聊天中修改时，AI
            会自动收到关联内容的概要，避免设定冲突、保持一致。
            （同类对象之间不绑定）
          </p>
          <ResourceTree label="搜索联动资源" storageKey={"links:" + self.kind}
            nodes={groups.flatMap((group) => {
              const root = resourceNodeId("link", group.kind);
              return [{ id: root, label: group.label }, ...group.items.map(({ id, label }) => ({
                id: resourceNodeId(group.kind, id), parent: root, key: resourceNodeId(group.kind, id), label,
              }))];
            })}
            channels={[{ label: "联动", batch: true,
              selected: new Set(groups.flatMap((group) => group.items.filter(({ id }) => isLinked(self, { kind: group.kind, id }))
                .map(({ id }) => resourceNodeId(group.kind, id)))),
              change: (keys, on) => {
                const refs = keys.map((key) => {
                  const [kind, id] = JSON.parse(key) as [LinkRef["kind"], string];
                  return { kind, id };
                });
                const same = (a: LinkRef, b: LinkRef) => a.kind === b.kind && a.id === b.id;
                void saveLinks(on ? [...links, ...refs.filter((ref) => !isLinked(self, ref)).map((ref) => ({ a: self, b: ref }))] :
                  links.filter(({ a, b }) => !refs.some((ref) => same(a, self) && same(b, ref) || same(b, self) && same(a, ref))));
              },
            }]} />

        </div>
      </div>
    </div>
  );
}
