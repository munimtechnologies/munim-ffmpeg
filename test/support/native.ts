/*
 * Runs the package's real source in Node: react-native-nitro-modules is
 * replaced with a stand-in for the native module that starts ffmpeg and
 * ffprobe as processes. The high-level helpers can then be tested end to end,
 * against real files, without a device.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { registerHooks } from 'node:module'

const FFMPEG = process.env.MUNIM_FFMPEG_TEST_FFMPEG ?? 'ffmpeg'
const FFPROBE = process.env.MUNIM_FFMPEG_TEST_FFPROBE ?? 'ffprobe'

function report(flag: string): string {
  const { stdout } = spawnSync(FFMPEG, ['-hide_banner', flag], {
    encoding: 'utf8',
  })
  return stdout ?? ''
}

/** Empty when there is no ffmpeg to test with. */
export const encoders = report('-encoders')
export const filters = report('-filters')
export const available =
  encoders !== '' && spawnSync(FFPROBE, ['-version']).status === 0

// Distributions rarely build openh264; x264 stands in for it.
const H264 = / libopenh264 /.test(encoders) ? 'libopenh264' : 'libx264'

/** Every command run, for checks on how a result was made. */
export const commands: string[][] = []
const running = new Map<number, ChildProcess>()
let sessions = 0

function start(
  program: string,
  arguments_: string[],
  onStatistics?: (...values: number[]) => void,
  onSessionCreated?: (id: number) => void
) {
  const sessionId = ++sessions
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const child = spawn(program, arguments_, {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    running.set(sessionId, child)
    let log = ''
    let printed = ''
    child.stdout.setEncoding('utf8').on('data', (chunk) => (printed += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      log += chunk
      const time = /time=(\d+):(\d+):([\d.]+)/.exec(chunk)
      if (time && onStatistics) {
        const speed = Number(/speed=\s*([\d.]+)/.exec(chunk)?.[1] ?? -1)
        const [, hours, minutes, seconds] = time.map(Number)
        const ms = (hours! * 3600 + minutes! * 60 + seconds!) * 1000
        onStatistics(ms, 0, 0, speed, 0, 0, 0)
      }
    })
    child.on('error', reject)
    child.on('close', (code) => {
      const cancelled = child.killed
      running.delete(sessionId)
      resolve({
        sessionId,
        returnCode: cancelled ? 255 : (code ?? -1),
        success: code === 0 && !cancelled,
        cancelled,
        state: 'completed',
        durationMs: Date.now() - startedAt,
        output: log + printed,
      })
    })
    onSessionCreated?.(sessionId)
  })
}

const native = {
  ffmpegVersion: 'test',
  execute(
    arguments_: string[],
    _onLog?: (message: string) => void,
    onStatistics?: (...values: number[]) => void,
    onSessionCreated?: (id: number) => void
  ) {
    commands.push(arguments_)
    return start(
      FFMPEG,
      arguments_.map((value) => (value === 'libopenh264' ? H264 : value)),
      onStatistics,
      onSessionCreated
    ).then((result) => {
      const session = result as { output: string }
      if (arguments_.includes('-encoders') && H264 !== 'libopenh264') {
        session.output = session.output.replace(/ libx264 /, ' libopenh264 ')
      }
      return session
    })
  },
  async getMediaInformation(path: string) {
    const flags = '-v error -print_format json -show_format -show_streams'
    const session = (await start(FFPROBE, [
      ...flags.split(' '),
      '-show_chapters',
      path,
    ])) as { success: boolean; output: string }
    if (!session.success) throw new Error(session.output)
    return session.output
  },
  cancel(sessionId?: number) {
    for (const [id, child] of running) {
      if (sessionId === undefined || id === sessionId) child.kill()
    }
  },
}

;(globalThis as Record<string, unknown>).munimFfmpegTestModule = native

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === 'react-native-nitro-modules') {
      return {
        url:
          'data:text/javascript,export const NitroModules = ' +
          '{ createHybridObject: () => globalThis.munimFfmpegTestModule }',
        shortCircuit: true,
      }
    }
    // The sources import each other without extensions, as Metro allows.
    return /^\.\.?\//.test(specifier) && !/\.[a-z]+$/.test(specifier)
      ? next(`${specifier}.ts`, context)
      : next(specifier, context)
  },
})
