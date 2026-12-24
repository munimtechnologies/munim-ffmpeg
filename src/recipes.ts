/*
 * Argument builders behind the high-level helpers (compressVideo(),
 * editVideo(), createHls() and the rest). Kept free of native imports so the
 * exact commands can be unit-tested.
 */

export type VideoCodec = 'h264' | 'hevc' | 'av1'

export interface Size {
  width: number
  height: number
}

/**
 * Hardware encoders first, in the order they are tried. Only one family exists
 * per platform build (VideoToolbox on iOS, MediaCodec on Android), so the list
 * is filtered against what the bundled FFmpeg reports.
 */
export const HARDWARE_ENCODERS: Record<VideoCodec, readonly string[]> = {
  h264: ['h264_videotoolbox', 'h264_mediacodec'],
  hevc: ['hevc_videotoolbox', 'hevc_mediacodec'],
  // Only some recent Android phones have an AV1 encoder; no iPhone or iPad does.
  av1: ['av1_mediacodec'],
}

/**
 * Software encoders the LGPL build ships. There is no software HEVC encoder:
 * x265 is GPL, so HEVC is hardware-only.
 */
export const SOFTWARE_ENCODERS: Record<VideoCodec, readonly string[]> = {
  h264: ['libopenh264'],
  hevc: [],
  // SVT-AV1 is several times faster but 64-bit only; libaom covers armeabi-v7a.
  av1: ['libsvtav1', 'libaom-av1'],
}

export function isHardwareEncoder(encoder: string): boolean {
  return /_(videotoolbox|mediacodec)$/.test(encoder)
}

/**
 * The size that fits inside `maxWidth` × `maxHeight` with the same aspect
 * ratio, never larger than the source or the box, rounded down to even
 * numbers because every 4:2:0 encoder needs them.
 */
export function fitWithin(
  width: number,
  height: number,
  maxWidth?: number,
  maxHeight?: number
): Size {
  const scale = Math.min(
    1,
    maxWidth && maxWidth > 0 ? maxWidth / width : 1,
    maxHeight && maxHeight > 0 ? maxHeight / height : 1
  )
  const even = (value: number) => Math.max(2, 2 * Math.floor(value / 2 + 1e-9))
  return { width: even(width * scale), height: even(height * scale) }
}

/**
 * A bitrate that keeps typical phone footage looking clean: about 0.07 bits
 * per pixel per frame for H.264, a third less for HEVC and half for AV1,
 * clamped to a range hardware encoders accept.
 */
export function defaultVideoBitrateKbits(
  width: number,
  height: number,
  frameRate: number,
  codec: VideoCodec
): number {
  const bitsPerPixel = { h264: 0.07, hevc: 0.045, av1: 0.035 }[codec]
  const fps = Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30
  const kbits = (width * height * Math.min(fps, 60) * bitsPerPixel) / 1000
  return Math.round(Math.min(40_000, Math.max(300, kbits)))
}

/**
 * Encoder-specific options. MediaCodec takes NV12 frames; the others take
 * planar 4:2:0. HEVC in MP4 is tagged `hvc1`, the only tag Apple's players
 * accept. The AV1 encoders get their fast presets: libaom's default is far too
 * slow for a phone.
 */
export function encoderArguments(encoder: string, codec: VideoCodec): string[] {
  const pixelFormat = encoder.endsWith('_mediacodec') ? 'nv12' : 'yuv420p'
  const tag = codec === 'hevc' ? ['-tag:v', 'hvc1'] : []
  const speed =
    encoder === 'libsvtav1'
      ? ['-preset', '10']
      : encoder === 'libaom-av1'
        ? ['-usage', 'realtime', '-cpu-used', '8', '-row-mt', '1']
        : []
  return ['-c:v', encoder, '-pix_fmt', pixelFormat, ...speed, ...tag]
}

export interface CompressCommand {
  input: string
  output: string
  encoder: string
  codec: VideoCodec
  /** Output size; omitted keeps the source size. */
  size?: Size
  videoBitrateKbits: number
  frameRate?: number
  audio: 'aac' | 'copy' | 'none'
  audioBitrateKbits: number
  /** Decode with VideoToolbox (iOS). */
  hardwareDecoding: boolean
  faststart: boolean
}

export function compressArguments(command: CompressCommand): string[] {
  const filters: string[] = []
  if (command.size) {
    filters.push(`scale=${command.size.width}:${command.size.height}`)
  }

  const audio =
    command.audio === 'none'
      ? ['-an']
      : command.audio === 'copy'
        ? ['-map', '0:a:0?', '-c:a', 'copy']
        : [
            '-map',
            '0:a:0?',
            '-c:a',
            'aac',
            '-b:a',
            `${command.audioBitrateKbits}k`,
          ]

  return [
    '-y',
    '-hide_banner',
    // Hardware decoding falls back to software by itself when VideoToolbox
    // cannot take a stream, and frames come back in system memory, so the
    // scale filter works unchanged.
    ...(command.hardwareDecoding ? ['-hwaccel', 'videotoolbox'] : []),
    '-i',
    command.input,
    // First video stream and, if present, first audio stream. Data and
    // subtitle tracks that MP4 cannot carry are left out instead of failing.
    '-map',
    '0:v:0',
    ...audio,
    ...(filters.length ? ['-vf', filters.join(',')] : []),
    ...encoderArguments(command.encoder, command.codec),
    '-b:v',
    `${command.videoBitrateKbits}k`,
    ...(command.frameRate ? ['-r', String(command.frameRate)] : []),
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

export interface ThumbnailCommand {
  input: string
  output: string
  timeSeconds: number
  size?: Size
  /** 0 (smallest) to 1 (best); ignored for lossless formats such as PNG. */
  quality: number
}

export function thumbnailArguments(command: ThumbnailCommand): string[] {
  const filters = command.size
    ? ['-vf', `scale=${command.size.width}:${command.size.height}`]
    : []
  return [
    '-y',
    '-hide_banner',
    // Seeking before -i jumps to the nearest keyframe and decodes forward to
    // the exact time, which is far faster than decoding from the start.
    '-ss',
    command.timeSeconds.toFixed(3),
    '-i',
    command.input,
    '-map',
    '0:v:0',
    '-frames:v',
    '1',
    ...filters,
    ...stillImageArguments(command.output, command.quality),
    command.output,
  ]
}

/**
 * Codec options for a single image, by the output's extension. WebP and AVIF
 * have muxers of their own; everything else goes through image2, whose
 * `-update 1` stops it from expecting a numbered file name.
 */
export function stillImageArguments(output: string, quality: number): string[] {
  const clamped = Math.min(1, Math.max(0, quality))
  if (/\.webp$/i.test(output)) {
    return ['-c:v', 'libwebp', '-quality', String(Math.round(clamped * 100))]
  }
  if (/\.avif$/i.test(output)) {
    return [
      '-c:v',
      'libaom-av1',
      '-still-picture',
      '1',
      '-cpu-used',
      '8',
      '-crf',
      String(Math.round(55 - clamped * 40)),
      '-pix_fmt',
      'yuv420p',
    ]
  }
  if (/\.jpe?g$/i.test(output)) {
    return ['-q:v', String(jpegQualityScale(clamped)), '-update', '1']
  }
  return ['-update', '1']
}

/** Maps a 0–1 quality onto FFmpeg's 2–31 JPEG scale (lower is better). */
export function jpegQualityScale(quality: number): number {
  const clamped = Math.min(1, Math.max(0, quality))
  return Math.round(31 - clamped * 29)
}

/** Fraction of the work done, 0–1, from a statistics callback's `timeMs`. */
export function progressFraction(
  timeMs: number,
  durationSeconds: number | undefined
): number | undefined {
  if (!durationSeconds || durationSeconds <= 0 || timeMs < 0) return undefined
  return Math.min(1, timeMs / 1000 / durationSeconds)
}

/** Milliseconds of work left, from how fast FFmpeg has been going so far. */
export function remainingMs(
  timeMs: number,
  durationSeconds: number | undefined,
  speed: number
): number | undefined {
  if (!durationSeconds || durationSeconds <= 0 || timeMs < 0) return undefined
  if (!Number.isFinite(speed) || speed <= 0) return undefined
  return Math.round(Math.max(0, durationSeconds * 1000 - timeMs) / speed)
}

/**
 * Escapes a value so it can be used inside a filter graph, for example as the
 * file name of `subtitles=filename=…`. Filter graphs are parsed twice, once
 * into filters and once into options, so the characters special to each pass
 * are escaped in turn; nothing needs quoting afterwards.
 */
export function escapeFilterValue(value: string): string {
  return value.replace(/([\\':])/g, '\\$1').replace(/([\\'[\],;])/g, '\\$1')
}

const seconds = (ms: number) => (ms / 1000).toFixed(3)

/** `-ss`/`-t` input options for a time range; empty for the whole input. */
export function rangeArguments(startMs?: number, endMs?: number): string[] {
  const start = startMs ?? 0
  return [
    ...(start > 0 ? ['-ss', seconds(start)] : []),
    ...(endMs !== undefined ? ['-t', seconds(endMs - start)] : []),
  ]
}

/**
 * Checks a time range and clamps it to the input's length.
 * Throws a `RangeError` for one that selects nothing.
 */
export function resolveRange(
  startMs: number | undefined,
  endMs: number | undefined,
  durationSeconds: number | undefined
): { startMs: number; endMs?: number; durationSeconds?: number } {
  const total =
    durationSeconds !== undefined ? durationSeconds * 1000 : undefined
  const start = startMs ?? 0
  if (!Number.isFinite(start) || start < 0) {
    throw new RangeError(`Invalid startMs: ${startMs}`)
  }
  if (endMs !== undefined && !(endMs > start)) {
    throw new RangeError(`endMs (${endMs}) must be after startMs (${start})`)
  }
  if (total !== undefined && start >= total) {
    throw new RangeError(
      `startMs (${start}) is past the end of the input (${Math.round(total)} ms)`
    )
  }
  const end =
    endMs !== undefined && total !== undefined ? Math.min(endMs, total) : endMs
  const stop = end ?? total
  return {
    startMs: start,
    endMs: end,
    durationSeconds: stop !== undefined ? (stop - start) / 1000 : undefined,
  }
}

export type OverlayPosition =
  | 'topLeft'
  | 'top'
  | 'topRight'
  | 'left'
  | 'center'
  | 'right'
  | 'bottomLeft'
  | 'bottom'
  | 'bottomRight'

export interface Watermark {
  /** Path of the image: PNG, WebP, JPEG or anything else FFmpeg decodes. */
  image: string
  /** Default `bottomRight`. */
  position?: OverlayPosition
  /** Distance from the edges, in output pixels. Default 16. */
  margin?: number
  /** Width as a fraction of the video's width. Default 0.2. */
  scale?: number
  /** 0 (invisible) to 1. Default 1. */
  opacity?: number
  /** When it appears and disappears, on the output's timeline. Default: always. */
  startMs?: number
  endMs?: number
}

export interface TextOverlay {
  /** The text; `\n` starts a new line. */
  text: string
  /** Default `bottom`. */
  position?: OverlayPosition
  /** Distance from the edges, in output pixels. Default 24. */
  margin?: number
  /** Height of the text in output pixels. Default: 5% of the video's height. */
  fontSize?: number
  /** A font installed on the device. Default: the system's sans-serif. */
  fontName?: string
  bold?: boolean
  italic?: boolean
  /** `#RRGGBB` or `#RRGGBBAA`. Default white. */
  color?: string
  /** Outline colour. Default black. */
  outlineColor?: string
  /** Outline width in pixels. Default: 1/16 of the font size; 0 for none. */
  outlineWidth?: number
  /** Draws a box of this colour behind the text instead of an outline. */
  backgroundColor?: string
  /** When it appears and disappears, on the output's timeline. Default: always. */
  startMs?: number
  endMs?: number
}

export interface BurnedSubtitles {
  /** Path of an SRT, ASS/SSA or WebVTT file, or of a video with a text subtitle track. */
  path: string
  /** Which subtitle track to use when `path` has several. Default 0. */
  streamIndex?: number
  /** Overrides ASS style fields, e.g. `{ Fontsize: 28, PrimaryColour: '&H00FFFF00' }`. */
  style?: Record<string, string | number>
  /** A directory with fonts to use in addition to the system's. */
  fontsDirectory?: string
}

function positionParts(position: OverlayPosition) {
  const vertical = /^top/.test(position)
    ? 'top'
    : /^bottom/.test(position)
      ? 'bottom'
      : 'middle'
  const horizontal = /left$/i.test(position)
    ? 'left'
    : /right$/i.test(position)
      ? 'right'
      : 'center'
  return { vertical, horizontal } as const
}

/** `overlay=x=…:y=…` for a watermark; W/H are the video, w/h the image. */
export function overlayFilter(watermark: Watermark): string {
  const margin = Math.round(watermark.margin ?? 16)
  const { vertical, horizontal } = positionParts(
    watermark.position ?? 'bottomRight'
  )
  const x = { left: `${margin}`, center: '(W-w)/2', right: `W-w-${margin}` }
  const y = { top: `${margin}`, middle: '(H-h)/2', bottom: `H-h-${margin}` }
  const start = seconds(watermark.startMs ?? 0)
  const enable =
    watermark.startMs === undefined && watermark.endMs === undefined
      ? ''
      : watermark.endMs === undefined
        ? `:enable='gte(t,${start})'`
        : `:enable='between(t,${start},${seconds(watermark.endMs)})'`
  return `overlay=x=${x[horizontal]}:y=${y[vertical]}${enable}`
}

/** `#RRGGBB[AA]` as ASS writes colours: `&HAABBGGRR`, with inverted alpha. */
export function assColor(color: string): string {
  const match =
    /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?$/i.exec(color)
  if (!match) {
    throw new TypeError(`Invalid colour ${color}: use #RRGGBB or #RRGGBBAA`)
  }
  const [, red, green, blue, alpha = 'ff'] = match
  const transparency = (255 - parseInt(alpha, 16)).toString(16).padStart(2, '0')
  return `&H${transparency}${blue}${green}${red}`.toUpperCase()
}

function assTime(ms: number): string {
  const centiseconds = Math.round(ms / 10)
  const pad = (value: number) => String(value).padStart(2, '0')
  return (
    `${Math.floor(centiseconds / 360_000)}:` +
    `${pad(Math.floor(centiseconds / 6000) % 60)}:` +
    `${pad(Math.floor(centiseconds / 100) % 60)}.${pad(centiseconds % 100)}`
  )
}

/**
 * An ASS script that draws text overlays. Text goes through libass rather than
 * FFmpeg's `drawtext` because libass finds the system fonts on both platforms;
 * `drawtext` would need a font file path on iOS.
 */
export function textOverlayScript(
  overlays: readonly TextOverlay[],
  size: Size
): string {
  const styles: string[] = []
  const events: string[] = []
  overlays.forEach((overlay, index) => {
    const fontSize = overlay.fontSize ?? Math.round(size.height * 0.05)
    const { vertical, horizontal } = positionParts(overlay.position ?? 'bottom')
    // ASS numbers positions like a numeric keypad: 1 bottom left, 9 top right.
    const alignment =
      { bottom: 0, middle: 3, top: 6 }[vertical] +
      { left: 1, center: 2, right: 3 }[horizontal]
    const margin = Math.round(overlay.margin ?? 24)
    const box = overlay.backgroundColor
    const border = overlay.outlineWidth ?? Math.max(1, fontSize / 16)
    // BorderStyle 3 fills a box in the outline colour, padded by the outline.
    const outline = box ? Math.max(2, fontSize / 5) : border
    const outlineColor = assColor(box ?? overlay.outlineColor ?? '#000000')
    // A comma would end the style field, and none is valid in a font name.
    const font = (overlay.fontName ?? 'sans-serif').replace(/[,\r\n]/g, ' ')
    const flag = (on?: boolean) => (on ? -1 : 0)
    styles.push(
      `Style: T${index},${font},${fontSize},${assColor(overlay.color ?? '#FFFFFF')},` +
        `&H00FFFFFF,${outlineColor},${outlineColor},${flag(overlay.bold)},${flag(overlay.italic)},` +
        `0,0,100,100,0,0,${box ? 3 : 1},${Number(outline.toFixed(2))},0,${alignment},` +
        `${margin},${margin},${margin},1`
    )
    // Braces start an override block and a backslash an escape such as \N, so
    // both are broken up with a word joiner to show as typed.
    const text = overlay.text
      .replace(/\\/g, '\\\u2060')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/\r\n|\r|\n/g, '\\N')
    events.push(
      `Dialogue: ${index},${assTime(overlay.startMs ?? 0)},` +
        `${assTime(overlay.endMs ?? 35_999_990)},T${index},,0,0,0,,${text}`
    )
  })
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    `PlayResX: ${size.width}`,
    `PlayResY: ${size.height}`,
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n')
}

/** The `subtitles` filter for a file. `path` must already be a plain path. */
export function subtitlesFilter(subtitles: BurnedSubtitles): string {
  const style = Object.entries(subtitles.style ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join(',')
  return [
    `subtitles=filename=${escapeFilterValue(subtitles.path)}`,
    ...(subtitles.streamIndex !== undefined
      ? [`si=${subtitles.streamIndex}`]
      : []),
    ...(subtitles.fontsDirectory
      ? [`fontsdir=${escapeFilterValue(subtitles.fontsDirectory)}`]
      : []),
    ...(style ? [`force_style=${escapeFilterValue(style)}`] : []),
  ].join(':')
}

/** `atempo` only sounds good between half and double speed, so it is chained. */
export function tempoFilters(speed: number): string[] {
  const filters: string[] = []
  let rest = speed
  while (rest > 2) {
    filters.push('atempo=2')
    rest /= 2
  }
  while (rest < 0.5) {
    filters.push('atempo=0.5')
    rest /= 0.5
  }
  if (Math.abs(rest - 1) > 1e-6) {
    filters.push(`atempo=${Number(rest.toFixed(6))}`)
  }
  return filters
}

export interface VideoEdits {
  startMs?: number
  endMs?: number
  /** In pixels of the video as displayed, before `rotate` and scaling. */
  crop?: { x: number; y: number; width: number; height: number }
  /** Clockwise. */
  rotate?: 0 | 90 | 180 | 270
  flipHorizontal?: boolean
  flipVertical?: boolean
  /** 2 plays twice as fast, 0.5 at half speed. */
  speed?: number
  /** 1 keeps the source's volume, 0 is silent. */
  volume?: number
  subtitles?: BurnedSubtitles
  watermark?: Watermark
  text?: TextOverlay | readonly TextOverlay[]
}

/** The picture size after cropping and rotating, before any scaling. */
export function editedSize(source: Size, edits: VideoEdits): Size {
  const { crop, rotate = 0 } = edits
  if (crop) {
    const inside =
      crop.x >= 0 &&
      crop.y >= 0 &&
      crop.width >= 2 &&
      crop.height >= 2 &&
      crop.x + crop.width <= source.width &&
      crop.y + crop.height <= source.height
    if (!inside) {
      throw new RangeError(
        `crop ${crop.width}x${crop.height}+${crop.x}+${crop.y} does not fit in the ${source.width}x${source.height} video`
      )
    }
  }
  const { width, height } = crop ?? source
  return rotate % 180 === 0
    ? { width, height }
    : { width: height, height: width }
}

/**
 * The filter graph behind editVideo(). Video ends in `[v]`; audio ends in
 * `[a]` when it needs filtering, which `hasAudio: false` turns off. The
 * watermark image is input 1.
 */
export function editGraph(
  edits: VideoEdits,
  size: Size,
  scale: boolean,
  hasAudio: boolean
): { graph: string; filtersAudio: boolean } {
  const speed = edits.speed ?? 1
  const start = edits.startMs ?? 0
  const video: string[] = []
  if (edits.crop) {
    const { x, y, width, height } = edits.crop
    video.push(`crop=${width}:${height}:${x}:${y}`)
  }
  if (edits.rotate === 90) video.push('transpose=clock')
  if (edits.rotate === 180) video.push('hflip', 'vflip')
  if (edits.rotate === 270) video.push('transpose=cclock')
  if (edits.flipHorizontal) video.push('hflip')
  if (edits.flipVertical) video.push('vflip')
  if (scale) video.push(`scale=${size.width}:${size.height}`)
  if (scale || edits.crop) video.push('setsar=1')
  if (edits.subtitles) {
    // Seeking restarts timestamps at 0, but subtitle files are timed against
    // the original video, so its clock is restored around the filter.
    const filter = subtitlesFilter(edits.subtitles)
    video.push(
      ...(start > 0
        ? [
            `setpts=PTS+${seconds(start)}/TB`,
            filter,
            `setpts=PTS-${seconds(start)}/TB`,
          ]
        : [filter])
    )
  }
  if (speed !== 1) video.push(`setpts=PTS/${speed}`)

  const texts =
    edits.text === undefined
      ? []
      : Array.isArray(edits.text)
        ? (edits.text as readonly TextOverlay[])
        : [edits.text as TextOverlay]
  // A data: URI carries the generated script, so no temporary file is needed.
  const text = texts.length
    ? `subtitles=filename=${escapeFilterValue(`data:text/plain,${textOverlayScript(texts, size)}`)}`
    : undefined

  const chains: string[] = []
  if (edits.watermark) {
    const { watermark } = edits
    const width = Math.max(1, Math.round(size.width * (watermark.scale ?? 0.2)))
    const opacity = watermark.opacity ?? 1
    chains.push(
      `[0:v:0]${video.join(',') || 'null'}[base]`,
      `[1:v:0]format=rgba,scale=${width}:-1` +
        `${opacity < 1 ? `,colorchannelmixer=aa=${Math.max(0, opacity)}` : ''}[mark]`,
      `[base][mark]${[overlayFilter(watermark), ...(text ? [text] : [])].join(',')}[v]`
    )
  } else {
    if (text) video.push(text)
    chains.push(`[0:v:0]${video.join(',') || 'null'}[v]`)
  }

  const audio: string[] = []
  if (hasAudio) {
    audio.push(...tempoFilters(speed))
    if (edits.volume !== undefined && edits.volume !== 1) {
      audio.push(`volume=${edits.volume}`)
    }
  }
  return {
    graph: [
      ...chains,
      ...(audio.length ? [`[0:a:0]${audio.join(',')}[a]`] : []),
    ].join(';'),
    filtersAudio: audio.length > 0,
  }
}

export interface EditCommand {
  input: string
  output: string
  edits: VideoEdits
  /** Output size. */
  size: Size
  /** Whether `size` differs from the cropped, rotated source. */
  scale: boolean
  encoder: string
  codec: VideoCodec
  videoBitrateKbits: number
  frameRate?: number
  /** `none` also covers inputs without an audio stream. */
  audio: 'aac' | 'copy' | 'none'
  audioBitrateKbits: number
  hardwareDecoding: boolean
  faststart: boolean
}

export function editArguments(command: EditCommand): string[] {
  const { edits } = command
  const { graph, filtersAudio } = editGraph(
    edits,
    command.size,
    command.scale,
    command.audio !== 'none'
  )
  const audio =
    command.audio === 'none'
      ? ['-an']
      : command.audio === 'copy'
        ? ['-map', '0:a:0', '-c:a', 'copy']
        : [
            '-map',
            filtersAudio ? '[a]' : '0:a:0',
            '-c:a',
            'aac',
            '-b:a',
            `${command.audioBitrateKbits}k`,
          ]
  return [
    '-y',
    '-hide_banner',
    ...(command.hardwareDecoding ? ['-hwaccel', 'videotoolbox'] : []),
    ...rangeArguments(edits.startMs, edits.endMs),
    '-i',
    command.input,
    ...(edits.watermark ? ['-i', edits.watermark.image] : []),
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    ...audio,
    ...encoderArguments(command.encoder, command.codec),
    '-b:v',
    `${command.videoBitrateKbits}k`,
    ...(command.frameRate ? ['-r', String(command.frameRate)] : []),
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

export function trimCopyArguments(command: {
  input: string
  output: string
  startMs: number
  endMs?: number
  faststart: boolean
}): string[] {
  return [
    '-y',
    '-hide_banner',
    ...rangeArguments(command.startMs, command.endMs),
    '-i',
    command.input,
    '-map',
    '0:v:0?',
    '-map',
    '0:a?',
    '-c',
    'copy',
    // A cut lands on the keyframe before it, so timestamps can start below 0.
    '-avoid_negative_ts',
    'make_zero',
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

/**
 * An input for the concat demuxer, passed as a data: URI so that no list file
 * has to be written. Each entry names its protocol; without one, the demuxer
 * would resolve the path relative to the data: URI.
 */
export function concatListUri(paths: readonly string[]): string {
  const entries = paths.map((path) => {
    if (/[\r\n]/.test(path)) {
      throw new TypeError(`A path to join contains a line break: ${path}`)
    }
    const url = /^[a-z][a-z0-9+.-]*:\/\//i.test(path) ? path : `file:${path}`
    return `file '${url.replace(/'/g, "'\\''")}'`
  })
  return `data:text/plain,ffconcat version 1.0\n${entries.join('\n')}\n`
}

export function concatCopyArguments(command: {
  inputs: readonly string[]
  output: string
  faststart: boolean
}): string[] {
  return [
    '-y',
    '-hide_banner',
    '-f',
    'concat',
    '-safe',
    '0',
    '-protocol_whitelist',
    'file,data,crypto,http,https,tcp,tls',
    '-i',
    concatListUri(command.inputs),
    '-map',
    '0:v:0?',
    '-map',
    '0:a:0?',
    '-c',
    'copy',
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

export interface ConcatClip {
  input: string
  hasAudio: boolean
  durationSeconds?: number
}

export function concatArguments(command: {
  clips: readonly ConcatClip[]
  output: string
  size: Size
  frameRate: number
  encoder: string
  codec: VideoCodec
  videoBitrateKbits: number
  audio: 'aac' | 'none'
  audioBitrateKbits: number
  faststart: boolean
}): string[] {
  const { width, height } = command.size
  const withAudio = command.audio !== 'none'
  const chains = command.clips.flatMap((clip, index) => {
    // Clips keep their aspect ratio: ones of another shape get black bars.
    const video =
      `[${index}:v:0]scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${command.frameRate},format=yuv420p[v${index}]`
    if (!withAudio) return [video]
    // Every segment needs audio for the concat filter; silent clips get silence.
    const audio = clip.hasAudio
      ? `[${index}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a${index}]`
      : `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=duration=${(clip.durationSeconds ?? 0).toFixed(3)}[a${index}]`
    return [video, audio]
  })
  const pads = command.clips
    .map((_, index) => `[v${index}]${withAudio ? `[a${index}]` : ''}`)
    .join('')
  const graph = [
    ...chains,
    `${pads}concat=n=${command.clips.length}:v=1:a=${withAudio ? 1 : 0}[v]${withAudio ? '[a]' : ''}`,
  ].join(';')
  return [
    '-y',
    '-hide_banner',
    ...command.clips.flatMap((clip) => ['-i', clip.input]),
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    ...(withAudio
      ? ['-map', '[a]', '-c:a', 'aac', '-b:a', `${command.audioBitrateKbits}k`]
      : []),
    ...encoderArguments(command.encoder, command.codec),
    '-b:v',
    `${command.videoBitrateKbits}k`,
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

export type AudioCodec = 'aac' | 'mp3' | 'opus' | 'flac' | 'wav' | 'copy'

/** The codec a file extension implies, or undefined for an unknown one. */
export function audioCodecForPath(path: string): AudioCodec | undefined {
  const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  switch (extension) {
    case 'm4a':
    case 'aac':
    case 'mp4':
      return 'aac'
    case 'mp3':
      return 'mp3'
    case 'opus':
    case 'ogg':
    case 'webm':
      return 'opus'
    case 'flac':
      return 'flac'
    case 'wav':
      return 'wav'
    default:
      return undefined
  }
}

export function extractAudioArguments(command: {
  input: string
  output: string
  codec: AudioCodec
  trackIndex: number
  startMs?: number
  endMs?: number
  bitrateKbits?: number
  sampleRate?: number
  channels?: number
}): string[] {
  const encoder = {
    aac: 'aac',
    mp3: 'libmp3lame',
    opus: 'libopus',
    flac: 'flac',
    wav: 'pcm_s16le',
    copy: 'copy',
  }[command.codec]
  const lossy = ['aac', 'mp3', 'opus'].includes(command.codec)
  return [
    '-y',
    '-hide_banner',
    ...rangeArguments(command.startMs, command.endMs),
    '-i',
    command.input,
    '-map',
    `0:a:${command.trackIndex}`,
    '-vn',
    '-c:a',
    encoder,
    ...(lossy ? ['-b:a', `${command.bitrateKbits ?? 128}k`] : []),
    ...(command.codec !== 'copy' && command.sampleRate
      ? ['-ar', String(command.sampleRate)]
      : []),
    ...(command.codec !== 'copy' && command.channels
      ? ['-ac', String(command.channels)]
      : []),
    command.output,
  ]
}

export function addAudioArguments(command: {
  input: string
  audio: string
  output: string
  mode: 'replace' | 'mix'
  volume: number
  originalVolume: number
  loop: boolean
  durationSeconds?: number
  bitrateKbits: number
  faststart: boolean
}): string[] {
  const added = `[1:a:0]volume=${command.volume}`
  // normalize=0 keeps both at the volumes asked for; amix would halve them.
  const graph =
    command.mode === 'mix'
      ? `[0:a:0]volume=${command.originalVolume}[original];${added}[added];` +
        '[original][added]amix=inputs=2:duration=longest:normalize=0[a]'
      : `${added}[a]`
  return [
    '-y',
    '-hide_banner',
    '-i',
    command.input,
    ...(command.loop ? ['-stream_loop', '-1'] : []),
    '-i',
    command.audio,
    '-filter_complex',
    graph,
    '-map',
    '0:v:0',
    '-map',
    '[a]',
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    `${command.bitrateKbits}k`,
    // The video decides how long the result is.
    ...(command.durationSeconds !== undefined
      ? ['-t', command.durationSeconds.toFixed(3)]
      : ['-shortest']),
    ...(command.faststart ? ['-movflags', '+faststart'] : []),
    command.output,
  ]
}

/** Rate audio is analysed at; peaks barely change and decoding stays cheap. */
const WAVEFORM_RATE = 16_000

export function waveformArguments(command: {
  input: string
  trackIndex: number
  startMs?: number
  endMs?: number
  durationSeconds: number
  samples: number
}): string[] {
  const window = Math.max(
    1,
    Math.ceil((command.durationSeconds * WAVEFORM_RATE) / command.samples)
  )
  return [
    '-hide_banner',
    ...rangeArguments(command.startMs, command.endMs),
    '-i',
    command.input,
    '-map',
    `0:a:${command.trackIndex}`,
    '-af',
    [
      `aresample=${WAVEFORM_RATE}`,
      'aformat=channel_layouts=mono',
      `asetnsamples=n=${window}:p=0`,
      'astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=Peak_level+RMS_level',
      // "-" is stdout, which ends up in the session's output.
      'ametadata=mode=print:file=-',
    ].join(','),
    '-f',
    'null',
    '-',
  ]
}

/** Reads the levels {@link waveformArguments} prints, as 0–1 amplitudes. */
export function parseWaveform(output: string): {
  peaks: number[]
  rms: number[]
} {
  const levels = (key: string) =>
    [
      ...output.matchAll(
        new RegExp(`lavfi\\.astats\\.Overall\\.${key}=(\\S+)`, 'g')
      ),
    ].map((match) => {
      const decibels = Number(match[1])
      // Digital silence prints as -inf.
      return Number.isFinite(decibels)
        ? Math.min(1, Number((10 ** (decibels / 20)).toFixed(4)))
        : 0
    })
  return { peaks: levels('Peak_level'), rms: levels('RMS_level') }
}

export type AnimatedImageFormat = 'gif' | 'webp' | 'apng'

export function animatedImageFormat(
  path: string
): AnimatedImageFormat | undefined {
  const extension = /\.(gif|webp|apng|png)$/i.exec(path)?.[1]?.toLowerCase()
  return extension === 'png'
    ? 'apng'
    : (extension as AnimatedImageFormat | undefined)
}

export function animatedImageArguments(command: {
  input: string
  output: string
  format: AnimatedImageFormat
  startMs?: number
  endMs?: number
  fps: number
  size: Size
  speed: number
  /** How many times it plays; 0 is forever. */
  plays: number
  /** 0–1, for WebP. */
  quality: number
}): string[] {
  const { width, height } = command.size
  const frames = [
    ...(command.speed !== 1 ? [`setpts=PTS/${command.speed}`] : []),
    `fps=${command.fps}`,
    `scale=${width}:${height}:flags=lanczos`,
  ].join(',')
  // GIF has 256 colours, so a palette made for this clip matters more than
  // anything else for quality.
  const graph =
    command.format === 'gif'
      ? `[0:v:0]${frames},split[frames][sample];[sample]palettegen=stats_mode=diff[palette];` +
        '[frames][palette]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle[v]'
      : `[0:v:0]${frames}[v]`
  const encoding = {
    // GIF counts repeats after the first play, with -1 for none.
    gif: [
      '-loop',
      String(
        command.plays === 0 ? 0 : command.plays === 1 ? -1 : command.plays - 1
      ),
    ],
    webp: [
      '-c:v',
      'libwebp_anim',
      '-quality',
      String(Math.round(Math.min(1, Math.max(0, command.quality)) * 100)),
      '-loop',
      String(command.plays),
    ],
    apng: ['-f', 'apng', '-plays', String(command.plays)],
  }[command.format]
  return [
    '-y',
    '-hide_banner',
    ...rangeArguments(command.startMs, command.endMs),
    '-i',
    command.input,
    '-filter_complex',
    graph,
    '-map',
    '[v]',
    ...encoding,
    command.output,
  ]
}

export function thumbnailStripArguments(command: {
  input: string
  output: string
  durationSeconds: number
  count: number
  columns: number
  tile: Size
  keyframesOnly: boolean
  quality: number
}): string[] {
  const rows = Math.ceil(command.count / command.columns)
  return [
    '-y',
    '-hide_banner',
    // Decoding keyframes alone makes a strip of a long video many times faster.
    ...(command.keyframesOnly ? ['-skip_frame', 'nokey'] : []),
    '-i',
    command.input,
    '-map',
    '0:v:0',
    '-vf',
    // At a rate of one frame per interval, fps shows what was on screen at the
    // middle of each interval.
    `fps=${command.count}/${command.durationSeconds.toFixed(3)},` +
      `scale=${command.tile.width}:${command.tile.height},` +
      `tile=${command.columns}x${rows}:nb_frames=${command.count}`,
    '-frames:v',
    '1',
    ...stillImageArguments(command.output, command.quality),
    command.output,
  ]
}

export interface HlsVariant {
  name: string
  size: Size
  videoBitrateKbits: number
}

export interface HlsCommand {
  input: string
  /** Created if missing. */
  directory: string
  segmentSeconds: number
  segmentType: 'mpegts' | 'fmp4'
  hasAudio: boolean
}

function hlsOutput(command: HlsCommand, names: readonly string[]): string[] {
  const directory = command.directory.replace(/\/+$/, '')
  const extension = command.segmentType === 'fmp4' ? 'm4s' : 'ts'
  return [
    '-f',
    'hls',
    '-hls_time',
    String(command.segmentSeconds),
    '-hls_playlist_type',
    'vod',
    '-hls_flags',
    'independent_segments',
    '-hls_segment_type',
    command.segmentType,
    '-hls_segment_filename',
    `${directory}/%v/segment_%04d.${extension}`,
    '-master_pl_name',
    'master.m3u8',
    '-var_stream_map',
    names
      .map(
        (name, index) =>
          `v:${index}${command.hasAudio ? `,a:${index}` : ''},name:${name}`
      )
      .join(' '),
    // %v in the directory makes the muxer create it, and its parents.
    `${directory}/%v/index.m3u8`,
  ]
}

/** Splits an H.264/HEVC + AAC file into segments without re-encoding. */
export function hlsCopyArguments(
  command: HlsCommand & { hevc: boolean }
): string[] {
  return [
    '-y',
    '-hide_banner',
    '-i',
    command.input,
    '-map',
    '0:v:0',
    ...(command.hasAudio ? ['-map', '0:a:0'] : []),
    '-c',
    'copy',
    // Apple's players refuse HEVC under its other tag, hev1.
    ...(command.hevc ? ['-tag:v', 'hvc1'] : []),
    ...hlsOutput(command, ['source']),
  ]
}

export function hlsArguments(
  command: HlsCommand & {
    variants: readonly HlsVariant[]
    encoder: string
    codec: VideoCodec
    frameRate: number
    audioBitrateKbits: number
    hardwareDecoding: boolean
  }
): string[] {
  const { variants } = command
  const splits = variants.map((_, index) => `[s${index}]`).join('')
  const graph = [
    `[0:v:0]split=${variants.length}${splits}`,
    ...variants.map(
      ({ size }, index) =>
        `[s${index}]scale=${size.width}:${size.height},setsar=1[v${index}]`
    ),
  ].join(';')
  return [
    '-y',
    '-hide_banner',
    ...(command.hardwareDecoding ? ['-hwaccel', 'videotoolbox'] : []),
    '-i',
    command.input,
    '-filter_complex',
    graph,
    ...variants.flatMap((_, index) => ['-map', `[v${index}]`]),
    ...(command.hasAudio ? variants.flatMap(() => ['-map', '0:a:0']) : []),
    ...encoderArguments(command.encoder, command.codec),
    ...variants.flatMap((variant, index) => [
      `-b:v:${index}`,
      `${variant.videoBitrateKbits}k`,
    ]),
    // Segments can only start on a keyframe, and players switch between
    // variants at segment boundaries, so every variant gets the same ones.
    '-g',
    String(Math.max(1, Math.round(command.frameRate * command.segmentSeconds))),
    '-force_key_frames',
    `expr:gte(t,n_forced*${command.segmentSeconds})`,
    ...(command.hasAudio
      ? ['-c:a', 'aac', '-b:a', `${command.audioBitrateKbits}k`]
      : []),
    ...hlsOutput(
      command,
      variants.map((variant) => variant.name)
    ),
  ]
}
