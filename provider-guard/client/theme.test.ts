import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginTheme } from "@getpaseo/plugin";
import { extraColors } from "./theme.js";

const onSurface = (surface0: string) => extraColors({ colors: { surface0 } } as PluginTheme);

test("picks the light or dark colours from the brightness of surface0", () => {
  assert.equal(onSurface("#ffffff").surface3, "#e4e4e7");
  assert.equal(onSurface("#181B1A").surface3, "#434645");
});
