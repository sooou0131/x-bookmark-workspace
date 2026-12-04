import test from "node:test";
import assert from "node:assert/strict";
import { indexedDB } from "fake-indexeddb";
import { normalizePost, cleanSettings } from "../src/shared/defaults.js";
import { originalImageUrl, normalizeMedia, preferredSource, mergeMedia, sourceKind, playbackPlan, SYNTHETIC_MASTER } from "../src/shared/media-model.js";
import * as db from "../src/background/database.js";
db.setDatabaseEngine(indexedDB);
const photo = "https://pbs.twimg.com/media/one.jpg?name=small";
const poster = "https://pbs.twimg.com/ext_tw_video_thumb/456/pu/img/a.jpg";
const stream = "https://video.twimg.com/ext_tw_video/456/pu/pl/master.m3u8";
test("legacy images become full-size media without losing the original stored URL", () => {
  const p = normalizePost({ url: "https://x.com/a/status/123", image: photo });
  assert.equal(p.image, photo);
  assert.equal(p.media.length, 1);
  assert.equal(p.media[0].url, "https://pbs.twimg.com/media/one?format=jpg&name=orig");
  assert.equal(originalImageUrl("https://pbs.twimg.com/media/one.png:large"), "https://pbs.twimg.com/media/one?format=png&name=orig");
  assert.equal(cleanSettings({ postView: "media" }).postView, "media");
});
test("multiple photos and stable video sources survive validation; blobs and unsafe URLs do not", () => {
  const items = normalizeMedia([
    { type: "photo", url: photo }, { type: "photo", url: originalImageUrl(photo) },
    { type: "photo", url: "https://pbs.twimg.com/media/one?name=small&format=jpg" },
    { type: "photo", url: "javascript:alert(1)" },
    { type: "video", poster, sources: [{ url: "blob:https://x.com/123" }, { url: "https://evil.test/a.mp4" }, { url: stream }] },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[1].sources.length, 1);
  assert.equal(items[1].sources[0].type, "hls");
  assert.equal(preferredSource([{ type: "mp4", width: 1280, height: 720, url: "a" }, { type: "mp4", width: 1920, height: 1080, url: "b" }]).url, "b");
  assert.equal(mergeMedia(items, [{ type: "video", poster }])[1].sources[0].url, stream);
  assert.equal(normalizeMedia([], "https://pbs.twimg.com/tweet_video_thumb/animated.jpg")[0].type, "gif");
});
test("media enrichment and backup round-trip preserve folders, saved times and text", async () => {
  const { folders } = await db.snapshot();
  const folder = folders[0];
  const original = { url: "https://x.com/a/status/123", text: "keep text", image: poster };
  const { saved } = await db.savePost(folder.id, original);
  await db.enrichMedia([{ ...original, media: [{ type: "video", poster, sources: [{ url: stream }] }] }]);
  const after = (await db.snapshot()).posts[0];
  assert.equal(after.savedAt, saved.savedAt);
  assert.equal(after.folderId, saved.folderId);
  assert.equal(after.text, saved.text);
  assert.equal(after.media[0].sources[0].url, stream);
  const backup = await db.exportBackup();
  await db.restoreBackup(backup);
  assert.deepEqual((await db.snapshot()).posts[0], after);
  const duplicate = await db.savePost(folder.id, original);
  assert.ok(duplicate.saved.savedAt >= saved.savedAt);
  assert.equal((await db.snapshot()).posts.length, 1);
});
test("X stream URLs are classified; segments are never saved as playable files", () => {
  const v = "https://video.twimg.com/ext_tw_video/9/pu";
  assert.equal(sourceKind(`${v}/pl/abc.m3u8?tag=12`), "master");
  assert.equal(sourceKind(`${v}/pl/avc1/1280x720/abc.m3u8`), "variant");
  assert.equal(sourceKind(`${v}/pl/mp4a/128000/abc.m3u8`), "audio");
  assert.equal(sourceKind(`${v}/vid/avc1/1280x720/abc.mp4?tag=12`), "mp4");
  assert.equal(sourceKind(`${v}/vid/avc1/0/3000/1280x720/abc.mp4`), "", "fMP4 init segment");
  assert.equal(sourceKind(`${v}/aud/mp4a/0/0/128000/abc.mp4`), "", "audio init segment");
  const plan = playbackPlan(normalizeMedia([{ type: "video", poster: "https://pbs.twimg.com/ext_tw_video_thumb/9/pu/img/a.jpg", sources: [
    { url: `${v}/pl/mp4a/128000/a.m3u8` }, { url: `${v}/pl/avc1/640x360/b.m3u8` }, { url: `${v}/pl/avc1/1280x720/c.m3u8` }, { url: `${v}/vid/avc1/0/0/1280x720/i.mp4` },
  ] }])[0].sources);
  assert.equal(plan.url, SYNTHETIC_MASTER);
  assert.match(plan.manifest, /TYPE=AUDIO.*mp4a\/128000\/a\.m3u8/);
  assert.ok(plan.manifest.indexOf("1280x720/c") < plan.manifest.indexOf("640x360/b"), "highest first");
  assert.equal(playbackPlan([{ url: `${v}/pl/abc.m3u8` }, { url: `${v}/pl/mp4a/128000/a.m3u8` }]).url, `${v}/pl/abc.m3u8`, "a master wins over the audio playlist");
});
