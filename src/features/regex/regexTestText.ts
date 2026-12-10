export const testStages = {
  direct: "直接试表达式",
  message: "普通消息处理后",
  display: "玩家看到之前",
  prompt: "发给模型之前",
} as const;

export const stageHelp = "默认直接试表达式，跳过启用状态和消息条件。要核对实际生效时机，再选普通消息、玩家显示前或发给模型前的结果。";
export const placementHelp = "按哪种消息来试。工作台默认用 AI 回复，测试用户输入等其他来源时再改。";
export const depthHelp = "按消息离聊天末尾的位置测试。只有正则限制了生效位置时才需要填写，留空不检查位置限制。";
export const timeoutHelp = "单条正则最多运行多久，默认 1500 毫秒。长文本确实需要更多时间时再调高。";
export const editHelp = "检查修改一条已有消息时如何处理。默认按新消息测试。";
export const macroHelp = '只在正则用到 {{user}} 等占位符时填写，例如 {"user":"小明"}。默认 {} 不提供额外值。';
