import { useMemo } from "react";
import { findLinks, normalizeLinkInjection } from "../../ai/authoringContext";
import type { FeatureKey } from "../../ai/types";
import { useWorkspace } from "../../storage/workspaceContext";
import { useCharacterCtx } from "../character/characterContext";
import { usePresetCtx } from "../preset/presetContext";
import { useWorldBookCtx } from "../worldbook/worldbookContext";
import { useWorkspaceFiles } from "./useWorkspaceFiles";

export function useAuthoringSources(feature: FeatureKey) {
  const { settings, links, skills, activeSkillIds, workspaceOf } = useWorkspace();
  const { activeCard, cards } = useCharacterCtx();
  const { activeBook, books } = useWorldBookCtx();
  const { activePreset, presets } = usePresetCtx();
  const id = feature === "character" ? activeCard?.id
    : feature === "worldbook" ? activeBook?.id : feature === "preset" ? activePreset?.id : undefined;
  const workspace = workspaceOf(feature);
  const files = useWorkspaceFiles(workspace);
  const sourceRef = useMemo(() => feature === "json" || feature === "regex" || feature === "protocol" || !id ? undefined : { kind: feature, id }, [feature, id]);
  const injection = useMemo(() => normalizeLinkInjection(settings.linkInjection), [settings.linkInjection]);
  const active = activeSkillIds(feature);
  const sources = useMemo(() => ({
    books: books ?? [],
    cards: cards ?? [],
    presets: presets ?? [],
    links: findLinks(sourceRef, links),
    skills: skills.filter(({ id: skillId }) => active.includes(skillId)),
    injection,
    workspace: files.text,
  }), [books, cards, presets, sourceRef, links, skills, active, injection, files.text]);
  return { targetId: id, activeBook, workspace, files, sources };
}
