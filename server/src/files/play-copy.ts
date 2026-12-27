// A light play copy of a video sent in a room (docs/decisions/20261227-video-play-copy.md): a phone's screen recording
// is often HEVC at 10-15 Mbit/s with its index at the end, so a slow connection waits for seconds of bytes before the
// first picture. The copy is H.264 High + AAC, at most 30 frames a second and 1920 px on its long side, CRF 23, its index
// first (+faststart) and no metadata (-map_metadata -1: no place, no camera, no title). A poster frame comes with it.
// Every run is a converter run like the AI's media reads (files/media.ts: the same input allow-lists, tools/isolate.ts
// runIsolated without network, only its own work folder), below interactive work (background), with 2 threads, a memory
// cap and a time limit of about 3x the video's length. The caller (rooms/files.ts) keeps the copy only when it is
// clearly smaller than the original; this module never touches the original.
import fs from 'node:fs'
import path from 'node:path'
import { copyOffLoop } from './copy-off-loop'
import { dropWork, INPUT_GUARD, MEDIA_MAX_SECONDS, mediaWork, probeMedia, scanDuration, type FfmpegTools } from './media'
import { runIsolated } from '../tools/isolate'

/** the copy's long side, at most */
export const PLAY_MAX_SIDE = 1920
/** frames a second, at most */
export const PLAY_MAX_FPS = 30
/** threads of one conversion (decode and encode each) */
export const PLAY_THREADS = 2
/** the copy is kept only when it is at most this share of the original's size */
export const PLAY_KEEP_RATIO = 0.9
/** longer videos get no copy (a conversion that would hold the converter slot for hours) */
export const PLAY_MAX_SECONDS = 2 * 3600
/** the poster's long side */
export const POSTER_SIDE = 640
const POSTER_MAX_BYTES = 2 * 1024 * 1024
const ENCODE_RSS_MIB = 1536
/** the encode's time limit: 3x the length plus this margin (a background run's wall clock is longer still: isolate.ts) */
const ENCODE_MARGIN_MS = 60_000
const POSTER_TIMEOUT_MS = 20_000
const COPY = 'play.mp4'

/** What a conversion left in its work folder; the caller removes `work` with dropWork (files/media.ts). */
export interface PlayCopyResult {
  work: string
  /** the copy in `work`, a plain single-link file; null when none was worth keeping */
  copy: string | null
  copySize: number
  /** a JPEG poster frame, or null */
  poster: Buffer | null
  /** the picture as shown (a rotation applied) */
  width: number
  height: number
}

/** The video filter: square pixels, the long side at most PLAY_MAX_SIDE (even sizes for yuv420p), at most PLAY_MAX_FPS. */
export function playFilter(fps: number | null): string {
  const side = `trunc(min(${PLAY_MAX_SIDE},X)/2)*2`
  // the long side capped and even; -2: the other side keeps the aspect, rounded to even (yuv420p needs even sizes)
  const scale = `scale='if(gte(iw,ih),${side.replace('X', 'iw')},-2)':'if(gte(iw,ih),-2,${side.replace('X', 'ih')})'`
  return [`scale='trunc(iw*sar/2)*2':ih`, 'setsar=1', scale, ...(fps && fps > PLAY_MAX_FPS ? [`fps=${PLAY_MAX_FPS}`] : []), 'format=yuv420p'].join(',')
}

/** The ffmpeg arguments of the copy (exported for tests). */
export function encodeArgs(input: string, video: number, audio: number | null, fps: number | null, out = COPY): string[] {
  const t = String(PLAY_THREADS)
  return ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', t, ...INPUT_GUARD, '-i', input,
    '-map', `0:${video}`, ...(audio === null ? ['-an'] : ['-map', `0:${audio}`]), '-sn', '-dn',
    '-map_metadata', '-1', '-map_chapters', '-1', '-fflags', '+bitexact',
    '-vf', playFilter(fps), '-filter_threads', '1',
    '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryfast', '-crf', '23', '-threads', t,
    ...(audio === null ? [] : ['-c:a', 'aac', '-b:a', '128k', '-ac', '2']),
    '-movflags', '+faststart', '-f', 'mp4', out]
}

/** A plain single-link regular file of the work folder (a converter taken over by the input could leave a link there). */
function plainOutput(work: string, name: string): fs.Stats | null {
  try { const st = fs.lstatSync(path.join(work, name)); return st.isFile() && st.nlink === 1 ? st : null } catch { return null }
}

/**
 * The play copy and poster of the video `src` (a file of the server's own: room storage). Null when there is no picture
 * to convert (an audio file, an unreadable or too long file); throws only when the work folder cannot be made. A failed
 * encode still gives the poster when one could be made.
 */
export async function makePlayCopy(tools: FfmpegTools, src: string, o: { workBase: string; signal?: AbortSignal }): Promise<PlayCopyResult | null> {
  const size = fs.statSync(src).size
  // a media work folder (vid-*): kept while this process runs it, removed at the next start when a stop interrupted it
  // (files/media.ts cleanMediaWork), so a 2 GB input does not wait for the 24 h scratch sweep
  const work = mediaWork(o.workBase)
  const input = `in${path.extname(src).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 6)}`
  let kept = false
  try {
    await copyOffLoop(src, path.join(work, input))
    let info
    try { info = await probeMedia(tools, work, input, o.signal) } catch { return null }
    if (!info.video) return null
    const seconds = info.durationSec ?? await scanDuration(tools, work, input, o.signal).catch(() => null)
    if (!seconds || seconds > Math.min(PLAY_MAX_SECONDS, MEDIA_MAX_SECONDS)) return null
    const out: PlayCopyResult = { work, copy: null, copySize: 0, poster: null, width: info.video.width, height: info.video.height }
    // the poster first: a short run, and useful even when the copy is not kept
    const p = await runIsolated({
      cmd: tools.ffmpeg, workDir: work, signal: o.signal, timeoutMs: POSTER_TIMEOUT_MS, maxStdout: POSTER_MAX_BYTES, maxRssMiB: 1024, background: true,
      maxWorkBytes: size + 16 * 1024 ** 2,
      args: ['-nostdin', '-hide_banner', '-loglevel', 'error', '-threads', '1', ...INPUT_GUARD, '-ss', Math.min(0.1, seconds / 2).toFixed(3), '-i', input,
        '-map', `0:${info.video.index}`, '-frames:v', '1', '-an', '-sn', '-dn', '-map_metadata', '-1',
        '-vf', `scale='trunc(iw*sar/2)*2':ih,setsar=1,scale='min(${POSTER_SIDE},iw)':'min(${POSTER_SIDE},ih)':force_original_aspect_ratio=decrease`,
        '-q:v', '5', '-f', 'image2pipe', '-c:v', 'mjpeg', 'pipe:1'],
    })
    const b = p.stdout
    if (!p.killed && p.code === 0 && b.length >= 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) out.poster = b
    const e = await runIsolated({
      cmd: tools.ffmpeg, workDir: work, signal: o.signal, background: true, cpuThreads: PLAY_THREADS,
      timeoutMs: Math.ceil(seconds * 3000) + ENCODE_MARGIN_MS, maxRssMiB: ENCODE_RSS_MIB, maxStdout: 1024 * 1024,
      // the input, and a copy no larger than it (a larger one is not kept anyway)
      maxWorkBytes: size * 2 + 16 * 1024 ** 2,
      args: encodeArgs(input, info.video.index, info.audio?.index ?? null, info.video.fps),
    })
    o.signal?.throwIfAborted()
    const st = !e.killed && e.code === 0 ? plainOutput(work, COPY) : null
    if (st && st.size > 0 && st.size <= size * PLAY_KEEP_RATIO) { out.copy = path.join(work, COPY); out.copySize = st.size }
    // no copy: the poster is kept only for an H.264 original, which every browser plays. With a poster the room's frame
    // fetches nothing until a click (preload none), so a video the browser cannot decode (HEVC, ProRes, MPEG-2 …) would
    // show a play mark that fails instead of becoming its file chip (web rooms/RoomMessages.tsx RoomVideo)
    if (!out.copy && info.video.codec !== 'h264') out.poster = null
    kept = true
    return out
  } finally {
    if (!kept) dropWork(work)
  }
}
