import { ResourceTree } from "../../components/ResourceTree";
import { selectableFolderNodes } from "../../components/resourceTreeData";
import type { WorldBook } from "../../types/worldbook";
import { WorldBookDialog } from "./WorldBookDialog";
import { indexWorldBook } from "./folders";
import type { WorldBookAuthoringOptions } from "./aiOperations";

export function WorldBookAuthoringDialog({ book, value, update, close }: {
  book: WorldBook;
  value: WorldBookAuthoringOptions;
  update(value: WorldBookAuthoringOptions): void;
  close(): void;
}) {
  const index = indexWorldBook(book);
  return (
    <WorldBookDialog title="世界书 AI 创作选项" close={close}>
      <div className="space-y-3 text-sm">
        <label className="block">
          <span className="label">新增条目的目录</span>
          <select className="input" value={value.placement}
            onChange={(event) => update({ ...value, placement: event.target.value as WorldBookAuthoringOptions["placement"] })}>
            <option value="auto">AI 自动分类</option>
            <option value="folder">指定文件夹</option>
            <option value="root">放入根目录</option>
          </select>
        </label>
        {value.placement === "folder" && <ResourceTree label="搜索目标文件夹" storageKey="worldbook-authoring-destination"
          nodes={selectableFolderNodes(index)} single={{ selected: value.folderId ?? "", change: (id) => update({ ...value, folderId: id }) }} />}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={value.allowCreateFolders}
            onChange={(event) => update({ ...value, allowCreateFolders: event.target.checked })} />
          允许 AI 提议创建文件夹
        </label>
        <label className="block">
          <span className="label">本书已有条目的正文参考</span>
          <select className="input" value={value.bodies}
            onChange={(event) => update({ ...value, bodies: event.target.value as WorldBookAuthoringOptions["bodies"] })}>
            <option value="excerpt">每条提供最多 2,000 字符</option>
            <option value="manual">仅提供手选条目正文</option>
            <option value="full">本书全部正文</option>
          </select>
        </label>
        <p className="text-xs text-muted">增量请求始终提供本书目录和稳定 ID。手选资料仍按所选范围提供全文。</p>
      </div>
    </WorldBookDialog>
  );
}
