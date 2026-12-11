// The designed cover, burned into the first frames of a Reel (bidar
// lib/social/cover.ts, the site's contract since 3 Dec 2026).
//
// Why: Buffer's API cannot take a cover picture for a video, only a moment of
// it (`thumbnailOffset`). The site hands every Reel job a `designedCover` (an
// SVG of 1080 by 1920 and how long it holds) and points Buffer at it only when
// the renderer says, in `done`, that the picture stands in the video
// (`coverAtMs`). Until 11 Dec 2026 the worker never drew it and never said so:
// Instagram took the frame at 1.8 s, an empty dark-teal frame on some formats,
// and the site held every Reel for the owner's tap.
//
// How: the worker draws the SVG as a still (composition `designed-cover`,
// src/DesignedCover.tsx, with the Reel's own Vazirmatn), lays it over the
// first `holdMs` of the rendered video with ffmpeg (no fade, the sound
// untouched), and reports `coverAtMs`. The same still goes up as cover.jpg.
// A seamless loop is never burned (its first frame must be its last).
import { execFileSync } from "node:child_process";
import fs from "node:fs";

export const FPS = 30;
/** The site sends 500 ms (15 frames); anything over 3 s would eat the hook. */
const MAX_HOLD_MS = 3000;

/**
 * The cover to burn into this job's Reel, or null with the reason. Pure: the
 * worker and the tests read it. `loop` is the composition's seamless cycle.
 */
export function coverToBurn(job, { loop = false } = {}) {
  const d = job?.designedCover;
  if (!d || typeof d !== "object") return { cover: null, why: "the site sent no designed cover" };
  if (loop) return { cover: null, why: "a seamless loop keeps its first frame" };
  const svg = typeof d.svg === "string" ? d.svg.trim() : "";
  if (!svg.startsWith("<svg") || !svg.endsWith("</svg>")) return { cover: null, why: "the designed cover is not an SVG" };
  // it is drawn inside the renderer's page: nothing that runs or loads from elsewhere
  if (/<script|<foreignObject|<iframe|javascript:|\son[a-z]+\s*=|\s(?:xlink:)?href\s*=\s*["'](?!#)/i.test(svg)) return { cover: null, why: "the designed cover holds something that is not a picture" };
  const holdMs = Number(d.holdMs);
  const atMs = Number(d.atMs);
  if (!Number.isInteger(holdMs) || holdMs < 1000 / FPS || holdMs > MAX_HOLD_MS) return { cover: null, why: "the designed cover has no usable hold" };
  if (!Number.isInteger(atMs) || atMs < 0 || atMs >= holdMs) return { cover: null, why: "the designed cover's moment is outside its hold" };
  return { cover: { svg, holdMs, atMs, frames: Math.max(1, Math.round((holdMs * FPS) / 1000)) }, why: "" };
}

/**
 * Lays the still over the first `frames` frames of the video, in place. The
 * picture is encoded again at the Reel's bitrate; the sound is copied.
 */
export function burnCover(video, still, frames, { bitrate = process.env.RENDER_VBR ?? "2300k" } = {}) {
  const tmp = video.replace(/\.mp4$/, ".cover.mp4");
  // up to the middle of the last held frame, so exactly `frames` frames show it whatever the rounding of their times
  const until = ((frames - 0.5) / FPS).toFixed(4);
  execFileSync(
    "ffmpeg",
    [
      "-v", "error", "-y", "-i", video, "-i", still,
      "-filter_complex", `[1:v]scale=1080:1920,format=yuv420p[c];[0:v][c]overlay=0:0:enable='lt(t\\,${until})':eof_action=repeat,format=yuv420p[v]`,
      "-map", "[v]", "-map", "0:a?",
      "-c:v", "libx264", "-b:v", bitrate, "-pix_fmt", "yuv420p", "-r", String(FPS),
      "-c:a", "copy", "-movflags", "+faststart", tmp,
    ],
    { stdio: "inherit" },
  );
  fs.renameSync(tmp, video);
}
