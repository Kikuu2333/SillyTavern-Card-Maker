import { useEffect, useState } from "react";
import type { LoadingEffect, ThemeId } from "../storage/workspace";

const OPENCODE_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

/** 主题 → 默认特效（auto 模式） */
const THEME_EFFECT: Record<ThemeId, LoadingEffect> = {
  dark: "openai", // 点阵脉冲（accent 色）
  light: "steam", // 细环
  claude: "claude",
  gemini: "gemini",
  openai: "openai",
  steam: "steam",
  battlenet: "battlenet",
  telegram: "telegram",
  wechat: "wechat",
  mica: "steam",
};

function resolveEffect(effect: LoadingEffect, theme: ThemeId): LoadingEffect {
  return effect === "auto" ? THEME_EFFECT[theme] : effect;
}

/**
 * AI 等待特效：跟随主题或显式选择。
 * opencode = CLI 盲文转圈 + Thinking…
 */
export default function LoadingIndicator({
  effect,
  theme,
}: {
  effect: LoadingEffect;
  theme: ThemeId;
}) {
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setFrame((f) => f + 1), 80);
    return () => window.clearInterval(timer);
  }, []);

  const actual = resolveEffect(effect, theme);

  switch (actual) {
    case "opencode":
      return (
        <span className="inline-flex items-center gap-1.5 text-sm text-accent">
          <span className="font-mono">
            {OPENCODE_FRAMES[frame % OPENCODE_FRAMES.length]}
          </span>
          <span className="text-muted">Thinking…</span>
        </span>
      );
    case "claude":
      return (
        <span className="stcm-loader-claude text-base" title="生成中">
          ✳
        </span>
      );
    case "gemini":
      return (
        <span className="stcm-loader-gemini text-base" title="生成中">
          ✦
        </span>
      );
    case "openai":
      return (
        <span className="stcm-dots" title="生成中">
          <span />
          <span />
          <span />
        </span>
      );
    case "steam":
      return <span className="stcm-loader-ring" title="生成中" />;
    case "battlenet":
      return <span className="stcm-loader-bnet" title="生成中" />;
    case "telegram":
      return (
        <span className="stcm-loader-tg text-base" title="生成中">
          ✈
        </span>
      );
    case "wechat":
      return (
        <span className="stcm-loader-wechat" title="生成中">
          <span />
          <span />
        </span>
      );
    default:
      return null;
  }
}
