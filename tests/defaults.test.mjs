import { accessibleAccent } from "../src/shared/colors.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanSettings,
  normalizePost,
  safePostUrl,
  safeMediaUrl,
  postKey,
  DEFAULT_SETTINGS,
} from "../src/shared/defaults.js";
test("settings are clamped, validated and defaulted", () => {
  const s = cleanSettings({
    holdMs: 1,
    backdropBlur: 999,
    theme: "invented",
    effects: false,
    accent: "#123456",
  });
  assert.equal(s.holdMs, 100);
  assert.equal(s.backdropBlur, 20);
  assert.equal(s.theme, DEFAULT_SETTINGS.theme);
  assert.equal(s.effects, false);
  assert.equal(s.accent, "#123456");
});
test("older hold durations resolve to a selectable preset", () => {
  assert.equal(cleanSettings({ holdMs: 1200 }).holdMs, 1000);
  assert.equal(cleanSettings({ holdMs: 1500 }).holdMs, 2000);
  assert.equal(cleanSettings({ holdMs: 5200 }).holdMs, 5000);
  assert.equal(cleanSettings({ holdMs: "100" }).holdMs, DEFAULT_SETTINGS.holdMs);
});
test("normalization uses an X status ID and strips tracking", () => {
  const p = normalizePost({
    url: "https://twitter.com/someone/status/12345?s=20",
    text: "hello",
  });
  assert.equal(p.url, "https://x.com/someone/status/12345");
  assert.equal(p.id, "12345");
  assert.equal(postKey("f", p.id), "f:12345");
});
test("rejects unrelated URLs and unsafe media", () => {
  assert.equal(safePostUrl("https://evil.test/person/status/123"), "");
  assert.equal(safePostUrl("javascript:alert(1)"), "");
  assert.equal(safeMediaUrl("https://evil.test/a.png"), "");
  assert.equal(
    safeMediaUrl("https://pbs.twimg.com/media/example.jpg"),
    "https://pbs.twimg.com/media/example.jpg",
  );
  assert.throws(() => normalizePost({ url: "https://x.com/home" }));
});

test("accent button fill keeps white labels readable", () => {
  for (const color of ["#ffffff", "#ffff00", "#368dd6", "#ff0000", "#000000"]) {
    const safe = accessibleAccent(color);
    const rgb = safe
      .match(/[0-9a-f]{2}/g)
      .map((x) => parseInt(x, 16) / 255)
      .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    const lum = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    assert.ok(1.05 / (lum + 0.05) >= 4.5, `${color} -> ${safe}`);
  }
});
