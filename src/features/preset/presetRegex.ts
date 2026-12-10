import { buildPresetJson } from "../../sillytavern/preset";
import type { Preset } from "../../types/preset";
import type { RegexLibrary } from "../../types/regex";
import { asRecord } from "../../utils/json";
import {
  REGEX_EXTENSION, defaultEmbeddedRegexPackaging, extractEmbeddedRegex, getEmbeddedRegex,
  packageEmbeddedRegex, type RegexPackagingSelection,
} from "../regex/characterRegex";

export const presetRegexOwner = (preset: Preset) => ({ ...preset, extensions: asRecord(preset.extra.extensions) });
const sourceOf = (preset: Preset) => ({ id: preset.id, field: "embeddedFromPresetId" as const });
export const getPresetEmbeddedRegex = (preset: Preset) => getEmbeddedRegex(presetRegexOwner(preset));
export const defaultPresetRegexPackaging = (preset: Preset) => defaultEmbeddedRegexPackaging(presetRegexOwner(preset));

export function prepareEditablePresetRegex(preset: Preset, library: RegexLibrary) {
  const { library: next, count, embeddedRegexIds, regexAssociations } = extractEmbeddedRegex(presetRegexOwner(preset), sourceOf(preset), library);
  return { preset: count ? { ...preset, embeddedRegexIds, regexAssociations } : preset, library: next, count };
}

export function packagePresetRegex(preset: Preset, library: RegexLibrary, selection?: RegexPackagingSelection) {
  return packageEmbeddedRegex(presetRegexOwner(preset), sourceOf(preset), library, selection, true);
}

export function exportPresetWithRegex(preset: Preset, library: RegexLibrary, selection: RegexPackagingSelection) {
  const data = buildPresetJson(preset);
  const { value } = packagePresetRegex(preset, library, selection);
  const extensions = asRecord(data.extensions);
  if (Object.prototype.hasOwnProperty.call(extensions, REGEX_EXTENSION) || value !== undefined) {
    const next = { ...extensions };
    if (value === undefined) delete next[REGEX_EXTENSION];
    else next[REGEX_EXTENSION] = value;
    data.extensions = next;
  }
  return JSON.stringify(data, null, 2);
}
