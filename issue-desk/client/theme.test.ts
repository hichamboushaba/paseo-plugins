import assert from "node:assert/strict";
import { test } from "node:test";
import { extraColors, softTint } from "./theme.js";

type PluginTheme = Parameters<typeof extraColors>[0];

const themed = (surface0: string, surface2: string, foreground: string) =>
  ({ colors: { surface0, surface2, foreground } }) as PluginTheme;

const light = themed("#fff", "#f4f4f5", "#1a1a1e");
const black = themed("#000000", "#181818", "#fafafa");

test("mixes the missing greys from the theme's own colours", () => {
  assert.equal(extraColors(light).surface3, "#e5e5e6");
  assert.equal(extraColors(black).surface3, "#333333");
});

test("raises the selected segment: white in light themes, grey in dark ones", () => {
  assert.equal(extraColors(light).segmentThumb, "#fff");
  assert.equal(extraColors(black).segmentThumb, "#333333");
});

test("follows the theme's appearance over the brightness of surface0 when it names one", () => {
  assert.equal(extraColors({ ...black, appearance: "light" }).segmentThumb, "#000000");
  assert.equal(softTint({ ...light, appearance: "dark" }, "#3e704a"), "#3e704a29");
});

test("tints status colours by the brightness of surface0", () => {
  assert.equal(softTint(light, "#3e704a"), "#3e704a1f");
  assert.equal(softTint(black, "#6cb17b"), "#6cb17b29");
});
