import { useState, type ReactNode } from "react";
import { WorldBookDialog } from "../features/worldbook/WorldBookDialog";

export function ResourceAuthorization({ title, requiresRead, authorize, reject, children }: {
  title: string;
  requiresRead: boolean;
  authorize(persist: boolean, read: boolean): void;
  reject(): void;
  children: ReactNode;
}) {
  const [read, setRead] = useState(false);
  return <WorldBookDialog title={title} close={reject} wide>
    <div className="space-y-3 text-sm">
      <p>此计划需要补充资源权限。授权后仍需审核差异并确认整批写入。</p>
      {children}
      {requiresRead && <label className="flex items-center gap-2">
        <input type="checkbox" checked={read} onChange={(event) => setRead(event.target.checked)} />
        允许向当前模型发送上述缺少读取权限的正文，并重新生成计划
      </label>}
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={requiresRead && !read} onClick={() => authorize(false, read)}>仅本次授权</button>
        <button className="btn" disabled={requiresRead && !read} onClick={() => authorize(true, read)}>当前会话持续授权</button>
        <button className="btn" onClick={reject}>拒绝授权</button>
      </div>
    </div>
  </WorldBookDialog>;
}
