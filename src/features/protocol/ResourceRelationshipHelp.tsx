export function ResourceRelationshipHelp() {
  return <details className="space-y-2 rounded border border-border p-2 text-xs">
    <summary className="cursor-pointer font-medium">各种关联有什么区别？</summary>
    <dl className="space-y-2">
      <div><dt className="font-medium">输出协议关联</dt>
        <dd className="text-muted">把世界书条目或正则与同一份输出格式约定对应起来，便于生成规则、提取字段和测试。</dd></div>
      <div><dt className="font-medium">AI 创作参考</dt>
        <dd className="text-muted">把选中的资料交给创作助手参考。协同创作中，还可单独允许 AI 为指定资源提出改动。</dd></div>
      <div><dt className="font-medium">角色扮演配套（RP 设计关联）</dt>
        <dd className="text-muted">在角色卡里记下这一套设计用到了哪些协议、世界书和正则，方便以后找回。</dd></div>
      <div><dt className="font-medium">导出时打包进角色卡</dt>
        <dd className="text-muted">在「导出角色卡」里选择真正写入文件的世界书和正则，并检查数量与顺序。</dd></div>
    </dl>
  </details>;
}
