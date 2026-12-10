import type { RegexProtocolBinding } from "./protocol";
import type { FolderId, WorldBookFolder } from "./worldbook";

export interface RegexScript extends Record<string, unknown> {
  id: string;
  scriptName: string;
  findRegex: string;
  replaceString: string;
  trimStrings: string[];
  placement: (number | string)[];
  disabled: boolean;
  markdownOnly: boolean;
  promptOnly: boolean;
  runOnEdit: boolean;
  substituteRegex: number | string | boolean;
  minDepth: number | null;
  maxDepth: number | null;
}

export interface RegexTestOptions {
  stage: "direct" | "message" | "display" | "prompt";
  placement: number;
  depth: number | null;
  isEdit: boolean;
  macros: Record<string, string>;
}

export interface RegexSample {
  id: string;
  name: string;
  input: string;
  expected: string | null;
  expectedMatches?: number;
  expectedNamed?: Record<string, string | null>[];
  options: RegexTestOptions;
}

export interface RegexMatch {
  start: number;
  end: number;
  text: string;
  captures: (string | null)[];
  named: Record<string, string | null>;
}

export interface RegexTestResult {
  output: string;
  matches: RegexMatch[];
  skipped?: string;
  unresolvedMacros: string[];
}

export type RegexRelatedTarget =
  | { kind: "worldbook-entry"; bookId: string; entryId: string }
  | { kind: "character-field"; cardId: string; field: string }
  | { kind: "output-format"; id: string }
  | { kind: "capture-binding"; capture: string; targetId: string };

export interface RegexResource {
  id: string;
  script: RegexScript;
  folderId: FolderId;
  displayOrder?: number;
  embeddedFromCardId?: string;
  embeddedFromPresetId?: string;
  embeddedIndex?: number;
  samples: RegexSample[];
  references?: RegexRelatedTarget[];
  protocolBindings?: RegexProtocolBinding[];
}

export interface RegexGroup {
  id: string;
  name: string;
  scriptIds: string[];
  outputProtocolIds?: string[];
}

export type RegexAssociation =
  | { kind: "script"; id: string; copied?: true }
  | { kind: "group"; id: string };

export interface RegexLibrary {
  entries: RegexResource[];
  folders: WorldBookFolder[];
  groups: RegexGroup[];
}

export interface RegexTextTemplate {
  id: string;
  name: string;
  input: string;
  category: string;
  description: string;
  options?: RegexTestOptions;
  createdAt: number;
  updatedAt: number;
}

export type RegexTestTarget = { kind: "script" | "group" | "card" | "preset"; id: string };
export interface RegexScenario {
  id: string;
  name: string;
  targets: RegexTestTarget[];
}

export type RegexWorkbenchPurpose = "test" | "preview" | "protocol";

export interface RegexWorkbenchState {
  purpose: RegexWorkbenchPurpose;
  input: string;
  templateId: string;
  protocolId?: string;
  protocolAliases?: boolean;
  protocolExpectation?: "valid" | "invalid";
  scriptId: string;
  mode: "single" | "sequence" | "compare";
  stage: RegexTestOptions["stage"];
  preview: "source" | "player" | "ai";
  options: RegexTestOptions;
  macroText: string;
  width: number;
  theme: "light" | "dark";
  layout: "columns" | "rows" | "switch";
  sequence: RegexTestTarget[];
  scenarios: RegexScenario[];
}
