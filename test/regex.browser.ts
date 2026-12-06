import { defaultTestOptions } from "../src/features/regex/regexData";
import { runRegexTest } from "../src/features/regex/runRegexTest";
import { newRegexScript } from "../src/sillytavern/regex";
import type { RegexScript } from "../src/types/regex";

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}

async function expectError(promise: Promise<unknown>, message: RegExp) {
  try {
    await promise;
  } catch (error) {
    check(message.test(String(error)), "Unexpected worker error: " + String(error));
    return;
  }
  throw new Error("The worker should have rejected.");
}

async function run() {
  const script: RegexScript = {
    ...newRegexScript(), findRegex: "/(a+)+$/", replaceString: "done",
  };
  await expectError(runRegexTest(script, "a".repeat(60) + "!", defaultTestOptions, 300), /超时/);

  const controller = new AbortController();
  const canceled = runRegexTest(script, "a".repeat(60) + "!", defaultTestOptions, 1000, controller.signal);
  controller.abort();
  await expectError(canceled, /AbortError/);

  const html = "<script>window.syntheticMarker = true</script>" + "合成".repeat(210_000);
  const result = await runRegexTest({ ...script, findRegex: "/^(ok)$/", replaceString: html }, "ok", defaultTestOptions, 3000);
  check(result.output === html, "Large literal replacement changed in transit.");
  check(result.matches[0].captures[0] === "ok", "The replacement worker did not recover.");
  check(!Object.hasOwn(window, "syntheticMarker"), "Imported script text was executed.");
  await expectError(runRegexTest({ ...script, findRegex: "/x/gg" }, "x", defaultTestOptions), /flags/);
}

void run().then(
  () => fetch("/result", { method: "POST", body: "PASS" }),
  (reason: unknown) => fetch("/result", { method: "POST", body: String(reason) }),
);
