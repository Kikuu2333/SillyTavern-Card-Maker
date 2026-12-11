export type PageId =
  | "character"
  | "worldbook"
  | "preset"
  | "protocol"
  | "regex"
  | "art"
  | "archive"
  | "settings";

export interface PageMeta {
  id: PageId;
  title: string;
  chatPlaceholder: string;
}

export const PAGES: PageMeta[] = [
  {
    id: "character",
    title: "角色卡",
    chatPlaceholder: "描述你想制作的角色，例如：我想做一个赛博朋克企业大小姐角色，同时还是个黑客……",
  },
  {
    id: "worldbook",
    title: "世界书",
    chatPlaceholder: "描述你想制作的世界设定，例如：我想做一个赛博朋克东京世界书……",
  },
  {
    id: "preset",
    title: "预设",
    chatPlaceholder: "描述你想要的预设，例如：我想做一个适合长篇角色扮演的预设，回复主动一些，文学性较高……",
  },
  { id: "protocol", title: "输出协议", chatPlaceholder: "描述要创建或同步调整的 RP 输出、世界书规则和正则…" },
  { id: "regex", title: "正则", chatPlaceholder: "描述匹配规则、美化方案或测试问题…" },
  { id: "art", title: "美术资产", chatPlaceholder: "" },
  {
    id: "archive",
    title: "存档",
    chatPlaceholder: "",
  },
  {
    id: "settings",
    title: "设置",
    chatPlaceholder: "",
  },
];
