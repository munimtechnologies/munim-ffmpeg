import { MunimFfmpeg } from './core'

export type {
  FFmpegLogCallback,
  FFmpegSessionResult,
  FFmpegSessionCreatedCallback,
  FFmpegSessionState,
  FFmpegStatisticsCallback,
  MunimFfmpeg as MunimFfmpegSpec,
} from './specs/MunimFfmpeg.nitro'
export type {
  MediaChapter,
  MediaFormat,
  MediaInformation,
  MediaStream,
  MediaSummary,
  AudioTrackSummary,
  ChapterSummary,
  SubtitleTrackSummary,
  VideoTrackSummary,
} from './media'
export {
  getDisplaySize,
  getFrameRate,
  getMediaDuration,
  getRotation,
  getVideoStream,
  normalizePath,
  summarizeMedia,
} from './media'
export { formatArguments, parseArguments } from './arguments'
export { escapeFilterValue } from './recipes'
export type {
  AnimatedImageFormat,
  AudioCodec,
  BurnedSubtitles,
  OverlayPosition,
  TextOverlay,
  VideoCodec,
  VideoEdits,
  Watermark,
} from './recipes'
export {
  cancel,
  cancelAll,
  execute,
  executeCommand,
  getFFmpegVersion,
  getMediaInformation,
  getSessionState,
  listDecoders,
  listDemuxers,
  listEncoders,
  listFilters,
  listHardwareEncoders,
  listMuxers,
  listProtocols,
  MunimFfmpegError,
  pause,
  pickEncoder,
  probe,
  probeCommand,
  resume,
  setLogBatchInterval,
} from './core'
export type { MunimFfmpegErrorCode } from './core'
export * from './helpers'

export default MunimFfmpeg
