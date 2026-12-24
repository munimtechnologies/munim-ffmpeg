import { NitroModules } from 'react-native-nitro-modules'
import type {
  FFmpegLogCallback,
  FFmpegSessionResult,
  FFmpegSessionCreatedCallback,
  FFmpegSessionState,
  FFmpegStatisticsCallback,
  MunimFfmpeg as MunimFfmpegSpec,
} from './specs/MunimFfmpeg.nitro'
import { parseArguments } from './arguments'
import { normalizePath, type MediaInformation } from './media'
import { isHardwareEncoder } from './recipes'
import {
  parseCodecs,
  parseFilters,
  parseFormats,
  parseProtocols,
} from './reports'

export const MunimFfmpeg =
  NitroModules.createHybridObject<MunimFfmpegSpec>('MunimFfmpeg')

/** Why a high-level helper such as {@link compressVideo} gave up. */
export type MunimFfmpegErrorCode =
  'NO_VIDEO_STREAM' | 'NO_AUDIO_STREAM' | 'NO_ENCODER' | 'CANCELLED' | 'FAILED'

export class MunimFfmpegError extends Error {
  readonly code: MunimFfmpegErrorCode
  /** The last FFmpeg run, when one happened. */
  readonly result?: FFmpegSessionResult

  constructor(
    code: MunimFfmpegErrorCode,
    message: string,
    result?: FFmpegSessionResult
  ) {
    super(message)
    this.name = 'MunimFfmpegError'
    this.code = code
    this.result = result
  }
}

export function execute(
  arguments_: string[],
  onLog?: FFmpegLogCallback,
  onStatistics?: FFmpegStatisticsCallback,
  onSessionCreated?: FFmpegSessionCreatedCallback
): Promise<FFmpegSessionResult> {
  return MunimFfmpeg.execute(
    arguments_.map(normalizePath),
    onLog,
    onStatistics,
    onSessionCreated
  )
}

export function probe(
  arguments_: string[],
  onLog?: FFmpegLogCallback,
  onSessionCreated?: FFmpegSessionCreatedCallback
): Promise<FFmpegSessionResult> {
  return MunimFfmpeg.probe(
    arguments_.map(normalizePath),
    onLog,
    onSessionCreated
  )
}

/**
 * {@link execute} for a command written as one string, the way FFmpegKit's
 * `FFmpegKit.execute(command)` takes it. The string is split with
 * {@link parseArguments}, so quote paths that contain spaces:
 *
 * ```ts
 * await executeCommand(`-i "${input}" -c:v copy "${output}"`)
 * ```
 *
 * Throws a `SyntaxError` for an unterminated quote.
 */
export function executeCommand(
  command: string,
  onLog?: FFmpegLogCallback,
  onStatistics?: FFmpegStatisticsCallback,
  onSessionCreated?: FFmpegSessionCreatedCallback
): Promise<FFmpegSessionResult> {
  return execute(parseArguments(command), onLog, onStatistics, onSessionCreated)
}

/** {@link probe} for a command written as one string; see {@link executeCommand}. */
export function probeCommand(
  command: string,
  onLog?: FFmpegLogCallback,
  onSessionCreated?: FFmpegSessionCreatedCallback
): Promise<FFmpegSessionResult> {
  return probe(parseArguments(command), onLog, onSessionCreated)
}

export function getMediaInformation(path: string): Promise<MediaInformation> {
  return MunimFfmpeg.getMediaInformation(normalizePath(path)).then(
    (value) => JSON.parse(value) as MediaInformation
  )
}

/**
 * Cancels one session. A queued session is dropped before it starts and a
 * running one is stopped; either way only that session settles as cancelled,
 * and every other session carries on. Finished and unknown ids are ignored.
 *
 * Without an id, cancels the running session and everything queued behind
 * it, like {@link cancelAll}.
 */
export function cancel(sessionId?: number): void {
  MunimFfmpeg.cancel(sessionId)
}

/** Cancels the running session and every queued one. */
export function cancelAll(): void {
  MunimFfmpeg.cancelAll()
}

/**
 * Pauses a session started with `execute()`, whether it is running or still
 * queued. FFmpeg stops reading its inputs and the rest of the pipeline idles
 * once it has drained, so a paused session costs no CPU. Output files stay
 * open, and `resume()` continues from exactly where it stopped: nothing is
 * re-encoded or skipped, and the `execute()` promise settles once, when the
 * work finishes. `cancel()` still works while paused.
 *
 * Returns false if the session is unknown, has finished, or is a probe.
 */
export function pause(sessionId: number): boolean {
  return MunimFfmpeg.pause(sessionId)
}

/** Resumes a paused session. Returns false if it was not paused. */
export function resume(sessionId: number): boolean {
  return MunimFfmpeg.resume(sessionId)
}

export function getSessionState(sessionId: number): FFmpegSessionState {
  return MunimFfmpeg.getSessionState(sessionId)
}

/**
 * How often log callbacks are delivered, in milliseconds. FFmpeg can log
 * thousands of lines a second at `-loglevel verbose` or `debug`, and every
 * callback is a separate hop onto the JavaScript thread, so by default lines
 * are collected natively and handed over at most every 100 ms, several lines
 * per callback. Every line still arrives, in order, and all of them have been
 * delivered by the time the session's promise settles.
 *
 * `0` delivers each message as FFmpeg logs it, as versions before 0.10 did.
 * Applies to sessions started after the call. Values are clamped to 0–5000.
 */
export function setLogBatchInterval(intervalMs: number): void {
  if (!Number.isFinite(intervalMs)) {
    throw new RangeError(`Invalid log batch interval: ${intervalMs}`)
  }
  MunimFfmpeg.setLogBatchInterval(Math.min(5000, Math.max(0, intervalMs)))
}

export function getFFmpegVersion(): string {
  return MunimFfmpeg.ffmpegVersion
}

// The bundled FFmpeg builds differ per platform: Android ships the MediaCodec
// hardware encoders, iOS ships VideoToolbox. Asking the binary what it
// supports is more reliable than hard-coding a per-platform table. Each
// report is fetched once and cached; a failed fetch is retried next time.
const reportCache = new Map<string, Promise<string[]>>()

function listReport(
  flag: string,
  parse: (output: string) => string[]
): Promise<string[]> {
  const cached = reportCache.get(flag)
  if (cached) return cached

  const request = execute(['-hide_banner', flag])
    .then((result) => {
      if (!result.success) {
        throw new Error(result.failStackTrace ?? result.output)
      }
      return parse(result.output)
    })
    .catch((error) => {
      reportCache.delete(flag)
      throw error
    })

  reportCache.set(flag, request)
  return request
}

/** Encoder names the bundled FFmpeg build can write, e.g. `libx264`. */
export function listEncoders(): Promise<string[]> {
  return listReport('-encoders', parseCodecs)
}

/** Decoder names the bundled FFmpeg build can read, e.g. `h264`. */
export function listDecoders(): Promise<string[]> {
  return listReport('-decoders', parseCodecs)
}

/** Container formats the bundled FFmpeg build can write, e.g. `matroska`. */
export function listMuxers(): Promise<string[]> {
  return listReport('-muxers', parseFormats)
}

/** Container formats the bundled FFmpeg build can read, e.g. `matroska`. */
export function listDemuxers(): Promise<string[]> {
  return listReport('-demuxers', parseFormats)
}

/** Filter names the bundled FFmpeg build provides, e.g. `subtitles`. */
export function listFilters(): Promise<string[]> {
  return listReport('-filters', parseFilters)
}

/** Protocol names the bundled FFmpeg build provides, e.g. `https`. */
export function listProtocols(): Promise<string[]> {
  return listReport('-protocols', parseProtocols)
}

/**
 * Returns the first available encoder from `candidates`, so one command can
 * run on both platforms:
 *
 * ```ts
 * const encoder = await pickEncoder(['libx264', 'h264_videotoolbox'])
 * ```
 */
export async function pickEncoder(
  candidates: string[]
): Promise<string | undefined> {
  const encoders = new Set(await listEncoders())
  return candidates.find((candidate) => encoders.has(candidate))
}

/** The hardware video encoders this device's build provides, e.g. `h264_videotoolbox`. */
export async function listHardwareEncoders(): Promise<string[]> {
  return (await listEncoders()).filter(isHardwareEncoder)
}
