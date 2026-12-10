import { ResourceSelect } from "../../components/ResourceSelect";
import { usePresetCtx } from "../preset/presetContext";
import { useState } from "react";
import { ProtocolPicker } from "../protocol/ProtocolAssociations";
import { useCharacterCtx } from "../character/characterContext";
import { regexJson } from "../../sillytavern/regex";
import { exportTextFile } from "../../utils/fileio";
import { genId } from "../../utils/id";
import { WorldBookDialog } from "../worldbook/WorldBookDialog";
import { cardsReferencingRegexGroups, regexImpactCardNames } from "./characterRegex";
import { orderedRegexResources } from "./regexData";
import { useRegexLibrary } from "./regexContext";
import { RegexOrder, RegexPicker } from "./RegexPicker";

export function RegexGroups({ onClose, simulate }: { onClose(): void; simulate(id: string): void }) {
  const { library, updateLibrary } = useRegexLibrary();
  const { cards } = useCharacterCtx();
  const { presets } = usePresetCtx();
  const [activeId, setActiveId] = useState("");
  const [nameDraft, setNameDraft] = useState<{ id?: string; name: string }>();
  const [error, setError] = useState("");
  const group = library.groups.find(({ id }) => id === activeId) ?? library.groups[0];
  const affected = group ? cardsReferencingRegexGroups(cards ?? [], new Set([group.id])) : [];
  const affectedPresets = group ? (presets ?? []).filter(({ regexAssociations }) =>
    regexAssociations?.some(({ kind, id }) => kind === "group" && id === group.id)) : [];
  const impact = [affected.length ? "会跟随本组更新的角色卡：" + regexImpactCardNames(affected) + "。" : "",
    affectedPresets.length ? "会跟随本组更新的预设：" + affectedPresets.map(({ name }) => name || "未命名预设").join("、") + "。" : "",
  ].join("");

  const selectGroup = (scriptIds: string[]) => {
    if (!group || cards === null) return;
    if (impact && !window.confirm("更新组成员或顺序？" + impact + "下次导出将使用新的组配置。")) return;
    updateLibrary((current) => ({
      ...current, groups: current.groups.map((item) => item.id === group.id ? { ...item, scriptIds } : item),
    }));
  };
  return (
    <WorldBookDialog title="正则组管理" close={onClose} wide>
      <div className="space-y-3">
        <p className="text-xs text-muted">把经常一起使用的正则放进同一组并排好顺序。工作台可一次加入整组，角色卡也可以跟随整组更新。</p>
        <div className="flex flex-wrap items-end gap-2">
          <ResourceSelect label="选择正则组" nodes={library.groups.map(({ id, name }) => ({ id, key: id, label: name }))}
            value={group?.id ?? ""} onChange={setActiveId} />
          <button className="btn" onClick={() => setNameDraft({ name: "" })}>新建正则组</button>
          {group && <>
            <button className="btn" onClick={() => { onClose(); simulate(group.id); }}>用此组模拟 RP</button>
            <button className="btn" onClick={() => setNameDraft({ id: group.id, name: group.name })}>重命名组</button>
            <button className="btn text-danger" disabled={cards === null} onClick={() => {
              if (window.confirm("删除正则组「" + group.name + "」？" + impact + "脚本资源会保留。")) {
                updateLibrary((current) => ({ ...current, groups: current.groups.filter(({ id }) => id !== group.id) }));
              }
            }}>删除组</button>
          </>}
        </div>
        {nameDraft && <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
          event.preventDefault();
          const name = nameDraft.name.trim();
          if (!name) return;
          if (nameDraft.id) {
            updateLibrary((current) => ({
              ...current, groups: current.groups.map((item) => item.id === nameDraft.id ? { ...item, name } : item),
            }));
          } else {
            const item = { id: genId(), name, scriptIds: [] };
            updateLibrary((current) => ({ ...current, groups: [...current.groups, item] }));
            setActiveId(item.id);
          }
          setNameDraft(undefined);
        }}>
          <label className="min-w-32 flex-1">
            <span className="label">正则组名称</span>
            <input className="input" autoFocus value={nameDraft.name}
              onChange={(event) => setNameDraft({ ...nameDraft, name: event.target.value })} />
          </label>
          <button className="btn btn-primary" disabled={!nameDraft.name.trim()}>保存名称</button>
          <button type="button" className="btn" onClick={() => setNameDraft(undefined)}>取消</button>
        </form>}
        {group && <>
          {impact && <p className="text-xs text-muted">{impact}</p>}
          <ProtocolPicker label="整组配合使用的输出协议"
            help="记录这组规则服务哪种输出格式。需核对具体字段时，还要在对应的单条正则里指定字段来源。" ids={group.outputProtocolIds} change={(outputProtocolIds) =>
            updateLibrary((current) => ({ ...current,
              groups: current.groups.map((item) => item.id === group.id ? { ...item, outputProtocolIds } : item),
            }))} />
          <RegexPicker storageKey="regex-group-members" library={library} ids={group.scriptIds} onChange={selectGroup} />
          <RegexOrder library={library} ids={group.scriptIds} onChange={selectGroup} />
          <button className="btn" disabled={!group.scriptIds.length} onClick={() => {
            const scripts = orderedRegexResources(library, group.scriptIds).map(({ script }) => script);
            void exportTextFile("regex-" + group.name.replace(/[<>:"/\\|?*]/g, "_") + ".json", regexJson(scripts), ["json"], true)
              .catch((reason: unknown) => setError(String(reason)));
          }}>导出组内脚本 JSON</button>
        </>}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </WorldBookDialog>
  );
}
