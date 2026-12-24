/*
 * High-level operations built on execute(): each one probes its input, picks
 * an encoder where it needs one, reports progress, and throws a
 * MunimFfmpegError instead of returning a failed session.
 */
import {
  execute,
  getMediaInformation,
  listEncoders,
  MunimFfmpegError,
} from './core'
import {
  getDisplaySize,
  getFrameRate,
  getMediaDuration,
  getRotation,
  getVideoStream,
  normalizePath,
  summarizeMedia,
  type MediaInformation,
  type MediaStream,
  type MediaSummary,
} from './media'
import {
  addAudioArguments,
  animatedImageArguments,
  animatedImageFormat,
  audioCodecForPath,
  compressArguments,
  concatArguments,
  concatCopyArguments,
  defaultVideoBitrateKbits,
  editArguments,
  editedSize,
  extractAudioArguments,
  fitWithin,
  HARDWARE_ENCODERS,
  hlsArguments,
  hlsCopyArguments,
  isHardwareEncoder,
  parseWaveform,
  progressFraction,
  remainingMs,
  resolveRange,
  SOFTWARE_ENCODERS,
  thumbnailArguments,
  thumbnailStripArguments,
  trimCopyArguments,
  waveformArguments,
  type AudioCodec,
  type BurnedSubtitles,
  type ConcatClip,
  type Size,
  type TextOverlay,
  type VideoCodec,
  type VideoEdits,
  type Watermark,
} from './recipes'
import type {
  FFmpegLogCallback,
  FFmpegSessionCreatedCallback,
  FFmpegSessionResult,
  FFmpegStatisticsCallback,
} from './specs/MunimFfmpeg.nitro'

export interface TranscodeProgress {
  /** 0–1, when the input's duration is known. */
  fraction?: number
  /** Estimated time left in milliseconds, from the speed so far. */
  etaMs?: number
  /** Output time written so far, in milliseconds. */
  timeMs: number
  sizeBytes: number
  bitrateKbits: number
  speed: number
  fps: number
}

/** Callbacks every high-level helper takes. */
export interface OperationCallbacks {
  onProgress?: (progress: TranscodeProgress) => void
  onLog?: FFmpegLogCallback
  /** Called for every FFmpeg run, so a retry reports its own id. */
  onSessionCreated?: FFmpegSessionCreatedCallback
}

/** How a helper that re-encodes video encodes it. */
export interface VideoEncodingOptions extends OperationCallbacks {
  /**
   * Output codec. Default `h264`. HEVC has no software fallback in this build;
   * AV1 is encoded in software except on recent Android phones.
   */
  codec?: VideoCodec
  /** Video bitrate. Default: chosen from the output size and frame rate. */
  videoBitrateKbits?: number
  /** Output frame rate. Default: the source's. */
  frameRate?: number
  /** AAC bitrate. Default 128. */
  audioBitrateKbits?: number
  /**
   * `prefer` (default): hardware encoder, then software if it fails.
   * `require`: hardware only. `avoid`: software only.
   */
  hardware?: 'prefer' | 'require' | 'avoid'
  /** Decode with VideoToolbox when encoding with it (iOS). Default true. */
  hardwareDecoding?: boolean
  /** Move the MP4 index to the front so playback can start while downloading. Default true. */
  faststart?: boolean
}

export interface CompressVideoOptions extends VideoEncodingOptions {
  /** Fit the picture inside this box, keeping its aspect ratio. Never upscales. */
  maxWidth?: number
  maxHeight?: number
  /** Default `aac`. `copy` keeps the source audio, `none` drops it. */
  audio?: 'aac' | 'copy' | 'none'
}

export interface CompressVideoResult {
  output: string
  encoder: string
  hardware: boolean
  width?: number
  height?: number
  videoBitrateKbits: number
  /** Every encoder tried, in order, with FFmpeg's return code. */
  attempts: Array<{ encoder: string; returnCode: number }>
  session: FFmpegSessionResult
}

/**
 * Wraps `onProgress` as the statistics callback `execute()` takes, so a custom
 * command reports a fraction and time left too:
 *
 * ```ts
 * const duration = getMediaDuration(await getMediaInformation(input))
 * await execute(args, undefined, trackProgress(duration, ({ fraction, etaMs }) => …))
 * ```
 *
 * `durationSeconds` is how long the output will be, not the input.
 */
export function trackProgress(
  durationSeconds: number | undefined,
  onProgress: (progress: TranscodeProgress) => void
): FFmpegStatisticsCallback {
  return (timeMs, sizeBytes, bitrateKbits, speed, _frame, fps) =>
    onProgress({
      fraction: progressFraction(timeMs, durationSeconds),
      etaMs: remainingMs(timeMs, durationSeconds, speed),
      timeMs,
      sizeBytes,
      bitrateKbits,
      speed,
      fps,
    })
}

function lastLine(session: FFmpegSessionResult | undefined): string {
  return session?.output.trim().split('\n').pop() ?? ''
}

/** Runs a command and throws unless it succeeds. `what` completes "Could not …". */
async function run(
  what: string,
  arguments_: string[],
  durationSeconds: number | undefined,
  callbacks: OperationCallbacks
): Promise<FFmpegSessionResult> {
  const session = await execute(
    arguments_,
    callbacks.onLog,
    callbacks.onProgress
      ? trackProgress(durationSeconds, callbacks.onProgress)
      : undefined,
    callbacks.onSessionCreated
  )
  if (!session.success) {
    throw new MunimFfmpegError(
      session.cancelled ? 'CANCELLED' : 'FAILED',
      `Could not ${what}: ${session.cancelled ? 'cancelled' : lastLine(session)}`,
      session
    )
  }
  return session
}

function requireVideo(
  information: MediaInformation,
  input: string
): MediaStream {
  const stream = getVideoStream(information)
  if (!stream) {
    throw new MunimFfmpegError(
      'NO_VIDEO_STREAM',
      `${input} has no video stream`
    )
  }
  return stream
}

function audioStreams(information: MediaInformation): MediaStream[] {
  return (information.streams ?? []).filter(
    (stream) => stream.codec_type === 'audio'
  )
}

function requireAudio(
  information: MediaInformation,
  input: string,
  trackIndex = 0
): MediaStream {
  const stream = audioStreams(information)[trackIndex]
  if (!stream) {
    throw new MunimFfmpegError(
      'NO_AUDIO_STREAM',
      trackIndex === 0
        ? `${input} has no audio stream`
        : `${input} has no audio track ${trackIndex}`
    )
  }
  return stream
}

/**
 * True when `path` holds at least one decodable video frame. An Android
 * emulator's MediaCodec encoder "succeeds" without writing any, so a return
 * code of 0 is not enough on its own.
 */
async function hasVideoFrames(path: string): Promise<boolean> {
  try {
    const stream = getVideoStream(await getMediaInformation(path))
    if (!stream) return false
    const frames = Number(stream.nb_frames)
    return !Number.isFinite(frames) || frames > 0
  } catch {
    return false
  }
}

/**
 * Runs `build(encoder)` with each encoder for the codec, hardware first, until
 * one writes video. `output` is the file that is checked for frames.
 */
async function encode(
  what: string,
  output: string,
  durationSeconds: number | undefined,
  options: VideoEncodingOptions,
  build: (encoder: string, hardwareDecoding: boolean) => string[]
): Promise<
  Pick<CompressVideoResult, 'encoder' | 'hardware' | 'attempts' | 'session'>
> {
  const codec = options.codec ?? 'h264'
  const hardware = options.hardware ?? 'prefer'
  const available = new Set(await listEncoders())
  const candidates = [
    ...(hardware === 'avoid' ? [] : HARDWARE_ENCODERS[codec]),
    ...(hardware === 'require' ? [] : SOFTWARE_ENCODERS[codec]),
  ].filter((encoder) => available.has(encoder))

  if (candidates.length === 0) {
    throw new MunimFfmpegError(
      'NO_ENCODER',
      `No ${codec} encoder available for hardware: '${hardware}'` +
        (codec === 'hevc' ? ' (HEVC is hardware-only in this build)' : '')
    )
  }

  const attempts: CompressVideoResult['attempts'] = []
  let last: FFmpegSessionResult | undefined

  for (const encoder of candidates) {
    const session = await execute(
      build(
        encoder,
        encoder.endsWith('_videotoolbox') && options.hardwareDecoding !== false
      ),
      options.onLog,
      options.onProgress
        ? trackProgress(durationSeconds, options.onProgress)
        : undefined,
      options.onSessionCreated
    )
    attempts.push({ encoder, returnCode: session.returnCode })
    last = session

    if (session.cancelled) {
      throw new MunimFfmpegError(
        'CANCELLED',
        `Could not ${what}: cancelled`,
        session
      )
    }
    if (session.success && (await hasVideoFrames(output))) {
      return {
        encoder,
        hardware: isHardwareEncoder(encoder),
        attempts,
        session,
      }
    }
  }

  throw new MunimFfmpegError(
    'FAILED',
    `Could not ${what}: every encoder failed (${attempts
      .map((attempt) => `${attempt.encoder}: ${attempt.returnCode}`)
      .join(', ')}): ${lastLine(last)}`,
    last
  )
}

/**
 * Re-encodes a video for sharing or upload, hardware-accelerated by default.
 *
 * Uses the platform's hardware encoder (VideoToolbox on iOS, MediaCodec on
 * Android), and on iOS also decodes with VideoToolbox. If the hardware path
 * fails, or writes no frames (as an Android emulator's MediaCodec does), it
 * retries with the software encoder. The picture is scaled to fit `maxWidth` ×
 * `maxHeight` without upscaling, rotation from phone footage is applied, and
 * progress is reported as a fraction of the input's duration.
 *
 * ```ts
 * const { encoder } = await compressVideo(input, output, {
 *   maxWidth: 1280,
 *   maxHeight: 1280,
 *   onProgress: ({ fraction, etaMs }) => setProgress(fraction ?? 0),
 * })
 * ```
 *
 * Throws {@link MunimFfmpegError}: `NO_VIDEO_STREAM`, `NO_ENCODER` (for
 * example HEVC with `hardware: 'avoid'`), `CANCELLED` if the session was
 * cancelled, or `FAILED` once every encoder has failed.
 */
export async function compressVideo(
  input: string,
  output: string,
  options: CompressVideoOptions = {}
): Promise<CompressVideoResult> {
  const codec = options.codec ?? 'h264'
  const information = await getMediaInformation(input)
  const stream = requireVideo(information, input)

  const source = getDisplaySize(stream)
  const target = source
    ? fitWithin(
        source.width,
        source.height,
        options.maxWidth,
        options.maxHeight
      )
    : undefined
  // Odd source sizes are scaled too: 4:2:0 encoders need even dimensions.
  const size =
    source &&
    target &&
    (target.width !== source.width || target.height !== source.height)
      ? target
      : undefined
  const videoBitrateKbits =
    options.videoBitrateKbits ??
    defaultVideoBitrateKbits(
      target?.width ?? 1280,
      target?.height ?? 720,
      options.frameRate ?? getFrameRate(stream) ?? 30,
      codec
    )

  const encoded = await encode(
    `compress ${input}`,
    output,
    getMediaDuration(information),
    options,
    (encoder, hardwareDecoding) =>
      compressArguments({
        input,
        output,
        encoder,
        codec,
        size,
        videoBitrateKbits,
        frameRate: options.frameRate,
        audio: options.audio ?? 'aac',
        audioBitrateKbits: options.audioBitrateKbits ?? 128,
        hardwareDecoding,
        faststart: options.faststart ?? true,
      })
  )
  return {
    output,
    width: target?.width,
    height: target?.height,
    videoBitrateKbits,
    ...encoded,
  }
}

export interface EditVideoOptions extends VideoEdits, CompressVideoOptions {}

export interface EditVideoResult extends CompressVideoResult {
  width: number
  height: number
  /** How long the output should be, when the input's duration is known. */
  durationMs?: number
}

/**
 * Applies any combination of edits in one encode: cut a range, crop, rotate,
 * flip, change speed and volume, scale down, burn in subtitles, and draw a
 * watermark and text. Doing them together avoids losing quality to several
 * encodes in a row. Encodes like {@link compressVideo}: hardware first, with
 * the software encoder as the fallback.
 *
 * ```ts
 * await editVideo(input, output, {
 *   startMs: 2000,
 *   endMs: 12000,
 *   crop: { x: 0, y: 420, width: 1080, height: 1080 },
 *   speed: 1.5,
 *   watermark: { image: logo, position: 'topRight', opacity: 0.8 },
 *   text: { text: 'Day one', position: 'bottom' },
 * })
 * ```
 *
 * Throws {@link MunimFfmpegError} like `compressVideo()`, and a `RangeError`
 * for a range or crop that lies outside the video.
 */
export async function editVideo(
  input: string,
  output: string,
  options: EditVideoOptions = {}
): Promise<EditVideoResult> {
  const codec = options.codec ?? 'h264'
  const speed = options.speed ?? 1
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new RangeError(`Invalid speed: ${options.speed}`)
  }
  const changesAudio =
    speed !== 1 || (options.volume !== undefined && options.volume !== 1)
  if (options.audio === 'copy' && changesAudio) {
    throw new RangeError(
      "audio: 'copy' cannot be combined with speed or volume, which re-encode it"
    )
  }

  const information = await getMediaInformation(input)
  const stream = requireVideo(information, input)
  const source = getDisplaySize(stream)
  if (!source) {
    throw new MunimFfmpegError(
      'NO_VIDEO_STREAM',
      `${input} has a video stream without a size`
    )
  }
  const range = resolveRange(
    options.startMs,
    options.endMs,
    getMediaDuration(information)
  )
  const edited = editedSize(source, options)
  const size = fitWithin(
    edited.width,
    edited.height,
    options.maxWidth,
    options.maxHeight
  )
  const videoBitrateKbits =
    options.videoBitrateKbits ??
    defaultVideoBitrateKbits(
      size.width,
      size.height,
      options.frameRate ?? getFrameRate(stream) ?? 30,
      codec
    )
  const durationSeconds =
    range.durationSeconds === undefined
      ? undefined
      : range.durationSeconds / speed
  const edits: VideoEdits = {
    ...options,
    startMs: range.startMs,
    endMs: range.endMs,
    // These end up inside the filter graph, where execute() cannot see a
    // file:// URI to convert.
    subtitles: options.subtitles && {
      ...options.subtitles,
      path: normalizePath(options.subtitles.path),
      fontsDirectory:
        options.subtitles.fontsDirectory &&
        normalizePath(options.subtitles.fontsDirectory),
    },
  }

  const encoded = await encode(
    `edit ${input}`,
    output,
    durationSeconds,
    options,
    (encoder, hardwareDecoding) =>
      editArguments({
        input,
        output,
        edits,
        size,
        scale: size.width !== edited.width || size.height !== edited.height,
        encoder,
        codec,
        videoBitrateKbits,
        frameRate: options.frameRate,
        audio:
          audioStreams(information).length === 0
            ? 'none'
            : (options.audio ?? 'aac'),
        audioBitrateKbits: options.audioBitrateKbits ?? 128,
        hardwareDecoding,
        faststart: options.faststart ?? true,
      })
  )
  return {
    output,
    width: size.width,
    height: size.height,
    durationMs:
      durationSeconds === undefined
        ? undefined
        : Math.round(durationSeconds * 1000),
    videoBitrateKbits,
    ...encoded,
  }
}

export interface TrimVideoOptions extends VideoEncodingOptions {
  /** Default 0. */
  startMs?: number
  /** Default: the end of the video. */
  endMs?: number
  /**
   * `copy` (default) cuts without re-encoding: instant and lossless, but the
   * cut can only start on a keyframe, so it begins up to a few seconds early.
   * `accurate` re-encodes to start on the exact frame.
   */
  mode?: 'copy' | 'accurate'
}

export interface TrimVideoResult {
  output: string
  /** The range asked for, clamped to the video's length. */
  startMs: number
  endMs?: number
  /** The encoder used; undefined with `mode: 'copy'`. */
  encoder?: string
  session: FFmpegSessionResult
}

/**
 * Cuts a range out of a video. Throws a `RangeError` for a range that selects
 * nothing, and {@link MunimFfmpegError} if FFmpeg fails.
 */
export async function trimVideo(
  input: string,
  output: string,
  options: TrimVideoOptions
): Promise<TrimVideoResult> {
  const information = await getMediaInformation(input)
  const range = resolveRange(
    options.startMs,
    options.endMs,
    getMediaDuration(information)
  )
  if (options.mode === 'accurate') {
    const { encoder, session } = await editVideo(input, output, options)
    return {
      output,
      startMs: range.startMs,
      endMs: range.endMs,
      encoder,
      session,
    }
  }
  const session = await run(
    `trim ${input}`,
    trimCopyArguments({
      input,
      output,
      startMs: range.startMs,
      endMs: range.endMs,
      faststart: options.faststart ?? true,
    }),
    range.durationSeconds,
    options
  )
  return { output, startMs: range.startMs, endMs: range.endMs, session }
}

/** Draws an image over a video; see {@link editVideo} to combine it with other edits. */
export function addWatermark(
  input: string,
  watermark: Watermark,
  output: string,
  options: CompressVideoOptions = {}
): Promise<EditVideoResult> {
  return editVideo(input, output, { ...options, watermark })
}

/** Draws text over a video; see {@link editVideo} to combine it with other edits. */
export function addText(
  input: string,
  text: TextOverlay | readonly TextOverlay[],
  output: string,
  options: CompressVideoOptions = {}
): Promise<EditVideoResult> {
  return editVideo(input, output, { ...options, text })
}

/**
 * Renders an SRT, ASS/SSA or WebVTT file into the picture, so the subtitles
 * show in every player. `subtitles` is a path, or an object to restyle them,
 * pick a track, or add fonts.
 */
export function burnSubtitles(
  input: string,
  subtitles: string | BurnedSubtitles,
  output: string,
  options: CompressVideoOptions = {}
): Promise<EditVideoResult> {
  return editVideo(input, output, {
    ...options,
    subtitles: typeof subtitles === 'string' ? { path: subtitles } : subtitles,
  })
}

export interface ConcatVideosOptions extends VideoEncodingOptions {
  /**
   * `auto` (default) joins without re-encoding when every clip has the same
   * codecs, size and audio format, and re-encodes otherwise. `copy` and
   * `reencode` force one or the other.
   */
  mode?: 'auto' | 'copy' | 'reencode'
  /** Output size when re-encoding. Default: the first clip's. Other shapes get black bars. */
  width?: number
  height?: number
  /** `none` drops the audio. Default `aac`; clips without audio become silence. */
  audio?: 'aac' | 'none'
}

export interface ConcatVideosResult {
  output: string
  mode: 'copy' | 'reencode'
  /** The encoder used; undefined when the clips were copied. */
  encoder?: string
  /** The clips' durations added up, when all are known. */
  durationMs?: number
  session: FFmpegSessionResult
}

/** Everything that has to match for clips to be joined without re-encoding. */
function copySignature(information: MediaInformation): string {
  const video = getVideoStream(information)
  const audio = audioStreams(information)[0]
  return JSON.stringify([
    video && [
      video.codec_name,
      video.profile,
      video.width,
      video.height,
      video.pix_fmt,
      video.color_transfer,
      getRotation(video),
    ],
    audio && [
      audio.codec_name,
      audio.profile,
      audio.sample_rate,
      audio.channels,
    ],
  ])
}

/**
 * Joins clips one after another. Clips from the same camera or app usually
 * share a format and are joined losslessly in an instant; a mix is scaled to
 * the first clip's size and re-encoded.
 *
 * Android `content://` clips are always re-encoded, because the lossless path
 * reads its inputs from a list FFmpeg opens itself.
 */
export async function concatVideos(
  inputs: readonly string[],
  output: string,
  options: ConcatVideosOptions = {}
): Promise<ConcatVideosResult> {
  if (inputs.length === 0) throw new RangeError('No videos to join')
  const requested = options.mode ?? 'auto'
  const copyable = !inputs.some((input) => input.startsWith('content://'))
  if (requested === 'copy' && !copyable) {
    throw new TypeError("mode: 'copy' cannot read content:// URIs")
  }

  const clips: Array<
    ConcatClip & { information: MediaInformation; stream: MediaStream }
  > = []
  for (const input of inputs) {
    const information = await getMediaInformation(input)
    clips.push({
      input,
      information,
      stream: requireVideo(information, input),
      hasAudio: audioStreams(information).length > 0,
      durationSeconds: getMediaDuration(information),
    })
  }
  const total = clips.every((clip) => clip.durationSeconds !== undefined)
    ? clips.reduce((sum, clip) => sum + clip.durationSeconds!, 0)
    : undefined
  const durationMs = total === undefined ? undefined : Math.round(total * 1000)

  const first = clips[0]!
  const signature = copySignature(first.information)
  const matching =
    options.width === undefined &&
    options.height === undefined &&
    options.audio !== 'none' &&
    clips.every((clip) => copySignature(clip.information) === signature)

  if (requested === 'copy' || (requested === 'auto' && copyable && matching)) {
    const session = await run(
      `join ${inputs.length} videos`,
      concatCopyArguments({
        inputs: inputs.map(normalizePath),
        output,
        faststart: options.faststart ?? true,
      }),
      total,
      options
    )
    return { output, mode: 'copy', durationMs, session }
  }

  const source = getDisplaySize(first.stream) ?? { width: 1280, height: 720 }
  const ratio = source.width / source.height
  const size = fitWithin(
    options.width ?? (options.height ? options.height * ratio : source.width),
    options.height ?? (options.width ? options.width / ratio : source.height)
  )
  const codec = options.codec ?? 'h264'
  const frameRate =
    options.frameRate ?? Math.min(60, getFrameRate(first.stream) ?? 30)
  const { encoder, session } = await encode(
    `join ${inputs.length} videos`,
    output,
    total,
    options,
    (candidate) =>
      concatArguments({
        clips,
        output,
        size,
        frameRate,
        encoder: candidate,
        codec,
        videoBitrateKbits:
          options.videoBitrateKbits ??
          defaultVideoBitrateKbits(size.width, size.height, frameRate, codec),
        audio:
          options.audio === 'none' || !clips.some((clip) => clip.hasAudio)
            ? 'none'
            : 'aac',
        audioBitrateKbits: options.audioBitrateKbits ?? 128,
        faststart: options.faststart ?? true,
      })
  )
  return { output, mode: 'reencode', encoder, durationMs, session }
}

export interface ExtractAudioOptions extends OperationCallbacks {
  /**
   * Default: from the output's extension (`.m4a`, `.mp3`, `.opus`/`.ogg`,
   * `.flac`, `.wav`). `copy` keeps the source's encoding; the output's
   * container then has to support it.
   */
  codec?: AudioCodec
  /** Which audio track, for files with several. Default 0. */
  trackIndex?: number
  startMs?: number
  endMs?: number
  /** For the lossy codecs. Default 128. */
  bitrateKbits?: number
  /** Default: the source's. */
  sampleRate?: number
  channels?: number
}

export interface ExtractAudioResult {
  output: string
  codec: AudioCodec
  durationMs?: number
  session: FFmpegSessionResult
}

/** Saves a video's (or audio file's) sound on its own, converted or copied. */
export async function extractAudio(
  input: string,
  output: string,
  options: ExtractAudioOptions = {}
): Promise<ExtractAudioResult> {
  const codec = options.codec ?? audioCodecForPath(output)
  if (!codec) {
    throw new TypeError(
      `Cannot tell which audio codec ${output} needs; pass the codec option`
    )
  }
  const information = await getMediaInformation(input)
  const trackIndex = options.trackIndex ?? 0
  requireAudio(information, input, trackIndex)
  const range = resolveRange(
    options.startMs,
    options.endMs,
    getMediaDuration(information)
  )
  const session = await run(
    `extract the audio of ${input}`,
    extractAudioArguments({
      ...options,
      input,
      output,
      codec,
      trackIndex,
      startMs: range.startMs,
      endMs: range.endMs,
    }),
    range.durationSeconds,
    options
  )
  return {
    output,
    codec,
    durationMs:
      range.durationSeconds === undefined
        ? undefined
        : Math.round(range.durationSeconds * 1000),
    session,
  }
}

export interface AddAudioOptions extends OperationCallbacks {
  /** `replace` (default) drops the video's own sound; `mix` plays both. */
  mode?: 'replace' | 'mix'
  /** Volume of the added audio. Default 1. */
  volume?: number
  /** Volume of the video's own sound with `mix`. Default 1. */
  originalVolume?: number
  /** Repeat the added audio until the video ends. Default false. */
  loop?: boolean
  /** AAC bitrate. Default 128. */
  audioBitrateKbits?: number
  faststart?: boolean
}

export interface AddAudioResult {
  output: string
  session: FFmpegSessionResult
}

/**
 * Puts an audio file on a video, such as music or a voice-over. The picture is
 * copied, not re-encoded, and the result is as long as the video.
 */
export async function addAudio(
  input: string,
  audio: string,
  output: string,
  options: AddAudioOptions = {}
): Promise<AddAudioResult> {
  const information = await getMediaInformation(input)
  const stream = requireVideo(information, input)
  requireAudio(await getMediaInformation(audio), audio)
  const durationSeconds =
    Number(stream.duration) || getMediaDuration(information)
  const session = await run(
    `add audio to ${input}`,
    addAudioArguments({
      input,
      audio,
      output,
      // A silent video has nothing to mix with.
      mode:
        options.mode === 'mix' && audioStreams(information).length > 0
          ? 'mix'
          : 'replace',
      volume: options.volume ?? 1,
      originalVolume: options.originalVolume ?? 1,
      loop: options.loop ?? false,
      durationSeconds,
      bitrateKbits: options.audioBitrateKbits ?? 128,
      faststart: options.faststart ?? true,
    }),
    durationSeconds,
    options
  )
  return { output, session }
}

export interface WaveformOptions extends OperationCallbacks {
  /** How many bars to return. Default 200. */
  samples?: number
  trackIndex?: number
  startMs?: number
  endMs?: number
}

export interface Waveform {
  /** The loudest moment of each interval, 0–1. */
  peaks: number[]
  /** The average level (RMS) of each interval, 0–1; closer to how loud it sounds. */
  rms: number[]
  /** Length of one interval. */
  intervalMs: number
  /** Length of the analysed range. */
  durationMs: number
}

/**
 * Measures how loud an audio or video file is over time, for drawing a
 * waveform. Nothing is written to disk. The levels are absolute: divide by
 * `Math.max(...peaks)` to make a quiet recording fill the view.
 */
export async function getWaveform(
  input: string,
  options: WaveformOptions = {}
): Promise<Waveform> {
  const samples = Math.round(options.samples ?? 200)
  if (!(samples >= 1 && samples <= 20_000)) {
    throw new RangeError(`samples must be 1–20000, got ${options.samples}`)
  }
  const information = await getMediaInformation(input)
  const trackIndex = options.trackIndex ?? 0
  const stream = requireAudio(information, input, trackIndex)
  const range = resolveRange(
    options.startMs,
    options.endMs,
    getMediaDuration(information) ?? (Number(stream.duration) || undefined)
  )
  if (range.durationSeconds === undefined) {
    throw new RangeError(
      `${input} does not say how long it is; pass endMs to measure part of it`
    )
  }
  const session = await run(
    `read the waveform of ${input}`,
    waveformArguments({
      input,
      trackIndex,
      startMs: range.startMs,
      endMs: range.endMs,
      durationSeconds: range.durationSeconds,
      samples,
    }),
    range.durationSeconds,
    options
  )
  // Encoder padding can add a sliver after the last interval.
  const { peaks, rms } = parseWaveform(session.output)
  const durationMs = Math.round(range.durationSeconds * 1000)
  return {
    peaks: peaks.slice(0, samples),
    rms: rms.slice(0, samples),
    intervalMs: durationMs / samples,
    durationMs,
  }
}

export interface AnimatedImageOptions extends OperationCallbacks {
  startMs?: number
  /** Default: the end of the video. Keep GIFs short; they grow quickly. */
  endMs?: number
  /** Default 12. */
  fps?: number
  /** Fit the image inside this box. Default: 480 wide. Never upscales. */
  maxWidth?: number
  maxHeight?: number
  /** 2 plays twice as fast. Default 1. */
  speed?: number
  /** How many times it plays; 0 (default) is forever. */
  plays?: number
  /** 0–1, WebP only. Default 0.75. */
  quality?: number
}

export interface AnimatedImageResult {
  output: string
  width: number
  height: number
  durationMs?: number
  session: FFmpegSessionResult
}

/**
 * Turns a video, or part of one, into an animated image. The output's
 * extension picks the format: `.gif`, `.webp` (much smaller, full colour) or
 * `.apng`/`.png` (lossless). GIFs get a colour palette made for the clip.
 */
export async function createAnimatedImage(
  input: string,
  output: string,
  options: AnimatedImageOptions = {}
): Promise<AnimatedImageResult> {
  const format = animatedImageFormat(output)
  if (!format) {
    throw new TypeError(
      `The output must end in .gif, .webp, .apng or .png: ${output}`
    )
  }
  const speed = options.speed ?? 1
  if (!Number.isFinite(speed) || speed <= 0) {
    throw new RangeError(`Invalid speed: ${options.speed}`)
  }
  const information = await getMediaInformation(input)
  const source = getDisplaySize(requireVideo(information, input))
  if (!source) {
    throw new MunimFfmpegError(
      'NO_VIDEO_STREAM',
      `${input} has a video stream without a size`
    )
  }
  const range = resolveRange(
    options.startMs,
    options.endMs,
    getMediaDuration(information)
  )
  const size = fitWithin(
    source.width,
    source.height,
    options.maxWidth ?? (options.maxHeight ? undefined : 480),
    options.maxHeight
  )
  const durationSeconds =
    range.durationSeconds === undefined
      ? undefined
      : range.durationSeconds / speed
  const session = await run(
    `create an animated image from ${input}`,
    animatedImageArguments({
      input,
      output,
      format,
      startMs: range.startMs,
      endMs: range.endMs,
      fps: options.fps ?? 12,
      size,
      speed,
      plays: Math.max(0, Math.round(options.plays ?? 0)),
      quality: options.quality ?? 0.75,
    }),
    durationSeconds,
    options
  )
  return {
    output,
    ...size,
    durationMs:
      durationSeconds === undefined
        ? undefined
        : Math.round(durationSeconds * 1000),
    session,
  }
}

export interface ThumbnailOptions {
  /** Where to grab the frame. Default 0; clamped to the video's length. */
  timeMs?: number
  /** Fit the image inside this box, keeping its aspect ratio. Never upscales. */
  maxWidth?: number
  maxHeight?: number
  /** From 0 (smallest) to 1 (best), for JPEG, WebP and AVIF. Default 0.8. */
  quality?: number
}

export interface Thumbnail {
  /** The output path, as passed in. */
  path: string
  width: number
  height: number
  /** The time the frame was taken from, after clamping. */
  timeMs: number
}

async function thumbnails(
  input: string,
  options: Omit<ThumbnailOptions, 'timeMs'>,
  frames: (durationMs: number | undefined) => Array<{
    timeMs: number
    output: string
  }>
): Promise<Thumbnail[]> {
  const information = await getMediaInformation(input)
  const stream = getVideoStream(information)
  const source = stream ? getDisplaySize(stream) : undefined
  if (!stream || !source) {
    throw new MunimFfmpegError(
      'NO_VIDEO_STREAM',
      `${input} has no video stream to take a thumbnail from`
    )
  }
  const duration = getMediaDuration(information)
  const durationMs = duration === undefined ? undefined : duration * 1000
  const target = fitWithin(
    source.width,
    source.height,
    options.maxWidth,
    options.maxHeight
  )
  const scaled =
    target.width !== source.width || target.height !== source.height

  const results: Thumbnail[] = []
  for (const { timeMs: requested, output } of frames(durationMs)) {
    let timeMs = Math.max(0, requested)
    // Seeking to the very end yields no frame; stay a little before it.
    if (durationMs !== undefined) {
      timeMs = Math.min(timeMs, Math.max(0, durationMs - 100))
    }
    await run(
      `take a thumbnail from ${input}`,
      thumbnailArguments({
        input,
        output,
        timeSeconds: timeMs / 1000,
        size: scaled ? target : undefined,
        quality: options.quality ?? 0.8,
      }),
      undefined,
      {}
    )
    results.push({ path: output, ...(scaled ? target : source), timeMs })
  }
  return results
}

/**
 * Writes one frame of a video to an image, like `expo-video-thumbnails`, but
 * for any format the bundled FFmpeg can read. The image format follows the
 * output's extension: `.jpg`/`.jpeg`, `.png`, `.webp` or `.avif`.
 *
 * Throws {@link MunimFfmpegError} with `NO_VIDEO_STREAM` or `FAILED`.
 */
export async function createThumbnail(
  input: string,
  output: string,
  options: ThumbnailOptions = {}
): Promise<Thumbnail> {
  const [thumbnail] = await thumbnails(input, options, () => [
    { timeMs: options.timeMs ?? 0, output },
  ])
  return thumbnail!
}

export interface ThumbnailsOptions extends Omit<ThumbnailOptions, 'timeMs'> {
  /** How many frames, spread evenly over the video. Default 10. */
  count?: number
  /** Take the frames at these times instead of spreading them evenly. */
  timesMs?: readonly number[]
}

/**
 * Writes several frames to separate images, for example for the timeline of a
 * trimming screen. `outputFor(index)` names each file. See
 * {@link createThumbnailStrip} for one image with all of them.
 *
 * ```ts
 * const frames = await createThumbnails(input, (i) => `${cache}frame-${i}.jpg`, {
 *   count: 8,
 *   maxHeight: 120,
 * })
 * ```
 */
export function createThumbnails(
  input: string,
  outputFor: (index: number) => string,
  options: ThumbnailsOptions = {}
): Promise<Thumbnail[]> {
  return thumbnails(input, options, (durationMs) => {
    const times = options.timesMs ?? evenTimes(options.count ?? 10, durationMs)
    return times.map((timeMs, index) => ({ timeMs, output: outputFor(index) }))
  })
}

/** The middle of each of `count` equal parts. */
function evenTimes(count: number, durationMs: number | undefined): number[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError(`Invalid count: ${count}`)
  }
  if (durationMs === undefined) {
    throw new RangeError('The video does not say how long it is')
  }
  return Array.from({ length: count }, (_, index) =>
    Math.round(((index + 0.5) * durationMs) / count)
  )
}

export interface ThumbnailStripOptions extends OperationCallbacks {
  /** How many frames, spread evenly over the video. Default 10. */
  count?: number
  /** Frames per row. Default: all in one row. */
  columns?: number
  /** Size of one frame: fits inside this box. Default: 160 wide. */
  maxTileWidth?: number
  maxTileHeight?: number
  /** From 0 (smallest) to 1 (best), for JPEG, WebP and AVIF. Default 0.8. */
  quality?: number
}

export interface ThumbnailStrip {
  path: string
  columns: number
  rows: number
  tileWidth: number
  tileHeight: number
  /** The time each frame stands for, left to right, top to bottom. */
  timesMs: number[]
}

/**
 * Writes one image with evenly spaced frames side by side: a scrubber's
 * timeline, or a sprite sheet for seek previews. Reads the video once; for
 * long videos only keyframes are decoded, so a frame can be a moment off.
 */
export async function createThumbnailStrip(
  input: string,
  output: string,
  options: ThumbnailStripOptions = {}
): Promise<ThumbnailStrip> {
  const count = options.count ?? 10
  const information = await getMediaInformation(input)
  const source = getDisplaySize(requireVideo(information, input))
  if (!source) {
    throw new MunimFfmpegError(
      'NO_VIDEO_STREAM',
      `${input} has a video stream without a size`
    )
  }
  const duration = getMediaDuration(information)
  const timesMs = evenTimes(
    count,
    duration === undefined ? undefined : duration * 1000
  )
  const columns = Math.min(count, Math.max(1, options.columns ?? count))
  const tile = fitWithin(
    source.width,
    source.height,
    options.maxTileWidth ?? (options.maxTileHeight ? undefined : 160),
    options.maxTileHeight
  )
  await run(
    `create a thumbnail strip from ${input}`,
    thumbnailStripArguments({
      input,
      output,
      durationSeconds: duration!,
      count,
      columns,
      tile,
      // Phones and most encoders place a keyframe every one to five seconds.
      keyframesOnly: duration! / count >= 5,
      quality: options.quality ?? 0.8,
    }),
    duration,
    options
  )
  return {
    path: output,
    columns,
    rows: Math.ceil(count / columns),
    tileWidth: tile.width,
    tileHeight: tile.height,
    timesMs,
  }
}

export interface HlsRendition {
  /** Fits the picture in this box, keeping its aspect ratio. Never upscales. */
  maxWidth?: number
  maxHeight?: number
  /** Default: chosen from the size and frame rate. */
  videoBitrateKbits?: number
}

export interface CreateHlsOptions extends Omit<
  VideoEncodingOptions,
  'videoBitrateKbits' | 'frameRate' | 'faststart'
> {
  /**
   * One entry per quality level players can switch between. Without any, the
   * video is split into segments without re-encoding when its codecs allow it
   * (H.264 or HEVC with AAC), or else encoded once at its own size.
   */
  renditions?: readonly HlsRendition[]
  /** Default 6, as Apple recommends. */
  segmentSeconds?: number
  /** Default `mpegts` for H.264, `fmp4` for HEVC and AV1, which need it. */
  segmentType?: 'mpegts' | 'fmp4'
}

export interface HlsResult {
  /** Path of the master playlist: what a player opens. */
  playlist: string
  /** True when the video was only split up, not re-encoded. */
  copied: boolean
  /** The encoder used; undefined when copied. */
  encoder?: string
  variants: Array<{
    /** Path of this variant's own playlist. */
    playlist: string
    width?: number
    height?: number
    videoBitrateKbits?: number
  }>
  session: FFmpegSessionResult
}

/**
 * Packages a video for HTTP Live Streaming: `master.m3u8` in `directory`
 * (created if missing), and a folder with a playlist and segments for each
 * quality level. Upload the directory as it is; the paths in it are relative.
 *
 * ```ts
 * const { playlist } = await createHls(input, `${cache}/stream`, {
 *   renditions: [{ maxHeight: 1080 }, { maxHeight: 720 }, { maxHeight: 480 }],
 * })
 * ```
 */
export async function createHls(
  input: string,
  directory: string,
  options: CreateHlsOptions = {}
): Promise<HlsResult> {
  const information = await getMediaInformation(input)
  const stream = requireVideo(information, input)
  const durationSeconds = getMediaDuration(information)
  const [audio] = audioStreams(information)
  // Converted here because the segment pattern added to it (%04d) would not
  // survive percent-decoding.
  const folder = normalizePath(directory).replace(/\/+$/, '')
  const playlist = `${folder}/master.m3u8`
  const segmentSeconds = options.segmentSeconds ?? 6
  if (!(segmentSeconds > 0)) {
    throw new RangeError(`Invalid segmentSeconds: ${options.segmentSeconds}`)
  }

  const copyable =
    !options.renditions?.length &&
    options.codec === undefined &&
    ['h264', 'hevc'].includes(stream.codec_name ?? '') &&
    (!audio || audio.codec_name === 'aac')
  const codec = options.codec ?? 'h264'
  const needsFmp4 = copyable ? stream.codec_name !== 'h264' : codec !== 'h264'
  if (needsFmp4 && options.segmentType === 'mpegts') {
    throw new TypeError('HEVC and AV1 in HLS need fmp4 segments')
  }
  const command = {
    input,
    directory: folder,
    segmentSeconds,
    segmentType: options.segmentType ?? (needsFmp4 ? 'fmp4' : 'mpegts'),
    hasAudio: audio !== undefined,
  } as const

  const source = getDisplaySize(stream)
  if (copyable) {
    const session = await run(
      `package ${input} for HLS`,
      hlsCopyArguments({ ...command, hevc: stream.codec_name === 'hevc' }),
      durationSeconds,
      options
    )
    return {
      playlist,
      copied: true,
      variants: [{ playlist: `${folder}/source/index.m3u8`, ...source }],
      session,
    }
  }

  const frameRate = getFrameRate(stream) ?? 30
  const variants = (options.renditions?.length ? options.renditions : [{}]).map(
    (rendition: HlsRendition, index) => {
      const size: Size = fitWithin(
        source?.width ?? 1280,
        source?.height ?? 720,
        rendition.maxWidth,
        rendition.maxHeight
      )
      return {
        // Names must be unique, and two levels can end up the same size.
        name: `${index}_${Math.min(size.width, size.height)}p`,
        size,
        videoBitrateKbits:
          rendition.videoBitrateKbits ??
          defaultVideoBitrateKbits(size.width, size.height, frameRate, codec),
      }
    }
  )
  const { encoder, session } = await encode(
    `package ${input} for HLS`,
    `${folder}/${variants[0]!.name}/index.m3u8`,
    durationSeconds,
    options,
    (candidate, hardwareDecoding) =>
      hlsArguments({
        ...command,
        variants,
        encoder: candidate,
        codec,
        frameRate,
        audioBitrateKbits: options.audioBitrateKbits ?? 128,
        hardwareDecoding,
      })
  )
  return {
    playlist,
    copied: false,
    encoder,
    variants: variants.map(({ name, size, videoBitrateKbits }) => ({
      playlist: `${folder}/${name}/index.m3u8`,
      ...size,
      videoBitrateKbits,
    })),
    session,
  }
}

/**
 * {@link getMediaInformation} as plain numbers and named tracks: duration,
 * size, the displayed resolution, frame rate, whether it is HDR, audio and
 * subtitle tracks, chapters and tags.
 */
export async function getMediaSummary(path: string): Promise<MediaSummary> {
  return summarizeMedia(await getMediaInformation(path))
}
