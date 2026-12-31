import assert from "node:assert/strict";
import { test } from "node:test";
import { extraColors, softTint } from "./theme.js";

type PluginTheme = Parameters<typeof extraColors>[0];

const onSurface = (surface0: string) => ({ colors: { surface0 } }) as PluginTheme;

test("picks the light or dark colours from the brightness of surface0", () => {
  assert.equal(extraColors(onSurface("#ffffff")).surface3, "#e4e4e7");
  assert.equal(extraColors(onSurface("#181B1A")).surface3, "#434645");
  assert.equal(softTint(onSurface("#fff"), "#3e704a"), "#3e704a1f");
  assert.equal(softTint(onSurface("#181b1a"), "#6cb17b"), "#6cb17b29");
});
