import type { RegexScript, RegexTestOptions } from "../../types/regex";
import { testRegex } from "./regexTestEngine";

self.onmessage = ({ data }: MessageEvent<{ script: RegexScript; input: string; options: RegexTestOptions }>) => {
  try {
    self.postMessage({ result: testRegex(data.script, data.input, data.options) });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
