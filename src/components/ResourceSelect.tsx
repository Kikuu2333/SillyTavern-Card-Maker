import { useState } from "react";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";
import { ResourceTree } from "./ResourceTree";
import type { ResourceNode } from "./resourceTreeData";

export function ResourceSelect({ label, nodes, value, onChange, noneLabel, storageKey }: {
  label: string;
  nodes: readonly ResourceNode[];
  value: string;
  onChange(value: string): void;
  noneLabel?: string;
  storageKey?: string;
}) {
  const [open, setOpen] = useState(false);
  const chosen = nodes.find(({ key }) => key === value)?.label;
  return <>
    <button type="button" className="btn max-w-64 truncate" aria-label={label} title={chosen ?? label} onClick={() => setOpen(true)}>
      {label}{chosen ? " · " + chosen : ""}
    </button>
    {open && <WorldBookDialog title={label} wide close={() => setOpen(false)}>
      <ResourceTree label={"搜索" + label} nodes={nodes} noneLabel={noneLabel} storageKey={storageKey ?? label}
        single={{ selected: value, change: (next) => { onChange(next); setOpen(false); } }} />
    </WorldBookDialog>}
  </>;
}
