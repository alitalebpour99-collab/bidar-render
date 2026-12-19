import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { tempoRange, voiceFiles } from "../voice.mjs";

// The site's Gemini narrator (until 1 Jan 2027) sends a WAV and its own tempo range.
test("tempoRange: a line's own range within 0.9–1.3, else Shahram's", () => {
  assert.deepEqual(tempoRange(undefined), [1.12, 1.22]);
  assert.deepEqual(tempoRange([1, 1.12]), [1, 1.12]);
  assert.deepEqual(tempoRange([0.5, 2]), [0.9, 1.3]);
  assert.deepEqual(tempoRange([1.2, 1.1]), [1.12, 1.22]);
});

test("a WAV take with tempo [1, 1.12] becomes an MP3 and keeps its pace within the range", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bvt-"));
  try {
    const src = path.join(dir, "src.wav");
    // 3 s tone, 0.6 s silence, 3 s tone (24 kHz mono)
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=f=220:d=3:r=24000", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono:d=0.6", "-f", "lavfi", "-i", "sine=f=330:d=3:r=24000", "-filter_complex", "[0][1][2]concat=n=3:v=0:a=1", "-ac", "1", src]);
    const text = "یک دو\nسه چهار";
    const n = text.length;
    const st = [...text].map((_, i) => (i < 5 ? (i / 5) * 3 : 3.6 + ((i - 6) / 7) * 3));
    const alignment = { characters: [...text], character_start_times_seconds: st, character_end_times_seconds: st.map((s, i) => (i + 1 < n ? st[i + 1] : 6.6)) };
    const [v] = voiceFiles([{ cue: "all", text, b64: fs.readFileSync(src).toString("base64"), seconds: 6.6, alignment, tempo: [1, 1.12] }], dir, "t", { format: "borders" });
    const out = fs.readFileSync(path.join(dir, v.file));
    assert.notEqual(out.subarray(0, 4).toString("latin1"), "RIFF", "re-encoded to MP3");
    const secs = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(dir, v.file)], { encoding: "utf8" }));
    // pause cut to ~0.12 s; target 36 s is longer than the take, so the tempo stays at its floor 1.0
    assert.ok(secs > 6.0 && secs < 6.4, `kept its natural pace (${secs})`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
