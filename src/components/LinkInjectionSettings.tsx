import { normalizeLinkInjection, type InjectionMode, type LinkInjection } from "../ai/authoringContext";
import { useWorkspace } from "../storage/workspaceContext";

export function InjectionModeOptions() {
  return <>
    <option value="full">完整注入</option>
    <option value="custom">自定义限制</option>
    <option value="off">不注入</option>
  </>;
}

export function LimitInput({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  return (
    <label className="block text-xs">
      <span className="label">{label}</span>
      <input className="input" type="number" min="0" step="1" value={value} onChange={(event) => {
        const next = event.target.valueAsNumber;
        if (Number.isSafeInteger(next) && next >= 0) onChange(next);
        else if (event.target.value === "") onChange(0);
      }} />
    </label>
  );
}

const groups = [
  { id: "worldbook", title: "联动世界书" },
  { id: "character", title: "联动角色卡" },
  { id: "preset", title: "联动预设" },
] as const;

export default function LinkInjectionSettings() {
  const { settings, updateSettings } = useWorkspace();
  const config = normalizeLinkInjection(settings.linkInjection);
  const update = <K extends keyof LinkInjection>(type: K, patch: Partial<LinkInjection[K]>) =>
    updateSettings({ linkInjection: { ...config, [type]: { ...config[type], ...patch } } });

  return (
    <section className="mx-auto max-w-2xl space-y-4 p-6">
      <h1 className="text-base font-semibold">自动联动资料</h1>
      <p className="text-xs text-muted">调整现有绑定向 AI 请求提供的设定。手选世界书参考始终发送全文。</p>
      {groups.map(({ id, title }) => (
        <div key={id} className="card space-y-3 p-4">
          <label className="block">
            <span className="label">{title}</span>
            <select className="input" value={config[id].mode}
              onChange={(event) => update(id, { mode: event.target.value as InjectionMode })}>
              <InjectionModeOptions />
            </select>
          </label>
          {config[id].mode === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              {id === "character" ? <>
                <LimitInput label="角色描述长度（字符）" value={config.character.description}
                  onChange={(description) => update(id, { description })} />
                <LimitInput label="角色性格长度（字符）" value={config.character.personality}
                  onChange={(personality) => update(id, { personality })} />
              </> : <>
                <LimitInput label="最多条目数" value={config[id].count} onChange={(count) => update(id, { count })} />
                <LimitInput label="单条正文长度（字符）" value={config[id].length} onChange={(length) => update(id, { length })} />
              </>}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
