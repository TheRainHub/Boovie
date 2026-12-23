import assert from "node:assert/strict";
import { companionPosition } from "../src/lib/reader/sync";

const audio = ["I", "II", "III"].map((title, i) => ({ title, startTime: i * 120, duration: 120 }));
const text = ["Preface", "I", "II", "III"].map((title, i) => ({ title, startPage: i * 15 + 1 }));
const progress = {
  bookId: "test", currentChapterIndex: 2, audioTimestamp: 0, percentage: 48, scrollOffsetOrPage: 0.25,
  bookmarks: [], completedChapters: [], updatedAt: 1,
};
const forward = companionPosition(text, audio, progress, "epub", true);
assert.equal(forward.currentChapterIndex, 1);
assert.equal(forward.audioTimestamp, 150);
const back = companionPosition(audio, text, { ...progress, ...forward }, "epub", false);
assert.equal(back.currentChapterIndex, 2);
assert.equal(back.scrollOffsetOrPage, 0.25);
assert.equal(back.percentage, 48);
const end = companionPosition(text, audio, { ...progress, scrollOffsetOrPage: 1 }, "fb2", true);
assert(end.audioTimestamp > 239 && end.audioTimestamp < 240);
assert.equal(companionPosition(audio, text, { ...progress, ...forward }, "pdf", false).scrollOffsetOrPage, 31);
assert.equal(companionPosition(text, audio, { ...progress, scrollOffsetOrPage: 31 }, "pdf", true).audioTimestamp, 120);
console.log("Chapter handoffs in both directions passed");
