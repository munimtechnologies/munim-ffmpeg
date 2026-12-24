import assert from 'node:assert/strict'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, before, describe, it } from 'node:test'
import { pathToFileURL } from 'node:url'

import { available, commands, encoders, filters } from './support/native.ts'

const ffmpeg = await import('../src/index.ts')

// Awkward on purpose: spaces, quotes and brackets all mean something to a
// filter graph or a concat list.
const directory = mkdtempSync(path.join(tmpdir(), "munim ffmpeg's [test], "))
const file = (name: string) => path.join(directory, name)
const software = { hardware: 'avoid' } as const

/** Average brightness of each frame, 16 being black. */
async function brightness(input: string, crop?: string): Promise<number[]> {
  const result = await ffmpeg.execute([
    '-i',
    input,
    '-vf',
    `${crop ? `crop=${crop},` : ''}signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`,
    '-f',
    'null',
    '-',
  ])
  assert.ok(result.success, result.output)
  return [...result.output.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]))
}

async function generate(output: string, graph: string, ...maps: string[]) {
  const result = await ffmpeg.execute([
    '-y',
    '-filter_complex',
    graph,
    ...maps.flatMap((map) => ['-map', map]),
    ...(maps.includes('[v]')
      ? [
          '-c:v',
          'libopenh264',
          '-pix_fmt',
          'yuv420p',
          '-b:v',
          '800k',
          '-g',
          '30',
        ]
      : []),
    output,
  ])
  assert.ok(result.success, result.output)
}

const near = (actual: number | undefined, expected: number, within: number) =>
  assert.ok(
    actual !== undefined && Math.abs(actual - expected) <= within,
    `${actual} is not within ${within} of ${expected}`
  )

const clip = file('clip.mp4') // 6 s, 640x360, 30 fps, 440 Hz tone
const portrait = file('portrait.mp4') // 2 s, 180x320, silent
const black = file('black.mp4') // 4 s, 320x240, black
const logo = file('logo.png')

describe(
  'high-level helpers',
  { skip: available ? false : 'needs ffmpeg and ffprobe on the PATH' },
  () => {
    before(async () => {
      await generate(
        clip,
        'testsrc2=s=640x360:r=30:d=6[v];sine=f=440:d=6:r=44100,volume=4[a]',
        '[v]',
        '[a]'
      )
      await generate(portrait, 'testsrc=s=180x320:r=25:d=2[v]', '[v]')
      await generate(black, 'color=black:s=320x240:r=10:d=4[v]', '[v]')
      const image = await ffmpeg.execute([
        '-y',
        '-filter_complex',
        'color=white:s=100x50:d=1[i]',
        '-map',
        '[i]',
        '-frames:v',
        '1',
        '-update',
        '1',
        logo,
      ])
      assert.ok(image.success, image.output)
    })
    after(() => rmSync(directory, { recursive: true, force: true }))

    it('summarises a file', async () => {
      const summary = await ffmpeg.getMediaSummary(clip)
      near(summary.durationMs, 6000, 100)
      assert.equal(summary.video?.codec, 'h264')
      assert.equal(summary.video?.width, 640)
      assert.equal(summary.video?.frameRate, 30)
      assert.equal(summary.video?.hdr, false)
      assert.equal(summary.audioTracks[0]?.codec, 'aac')
      assert.equal(summary.audioTracks[0]?.sampleRate, 44100)
    })

    it('compresses with progress and time left', async () => {
      const progress: Array<{ fraction?: number }> = []
      const output = file('small.mp4')
      const result = await ffmpeg.compressVideo(clip, output, {
        ...software,
        maxWidth: 320,
        onProgress: (value) => progress.push(value),
      })
      assert.equal(result.width, 320)
      assert.ok(progress.length > 0)
      near(progress.at(-1)?.fraction, 1, 0.05)
    })

    it('trims by copying and accurately', async () => {
      const copied = await ffmpeg.trimVideo(clip, file('copy.mp4'), {
        startMs: 2000,
        endMs: 4000,
      })
      assert.equal(copied.encoder, undefined)
      near((await ffmpeg.getMediaSummary(copied.output)).durationMs, 2000, 150)
      const accurate = await ffmpeg.trimVideo(clip, file('accurate.mp4'), {
        ...software,
        mode: 'accurate',
        startMs: 2500,
        endMs: 60_000,
      })
      assert.equal(accurate.encoder, 'libopenh264')
      near(accurate.endMs, 6000, 100)
      near(
        (await ffmpeg.getMediaSummary(accurate.output)).durationMs,
        3500,
        100
      )
      await assert.rejects(
        ffmpeg.trimVideo(clip, file('x.mp4'), { startMs: 7000 }),
        RangeError
      )
    })

    it('applies several edits in one encode', async () => {
      const before = commands.length
      const result = await ffmpeg.editVideo(clip, file('edited.mp4'), {
        ...software,
        startMs: 1000,
        endMs: 5000,
        crop: { x: 100, y: 20, width: 320, height: 240 },
        rotate: 90,
        flipHorizontal: true,
        speed: 4,
        volume: 0.5,
        watermark: {
          // A URI, as file system modules return them.
          image: pathToFileURL(logo).href,
          position: 'topLeft',
          opacity: 0.5,
          endMs: 500,
        },
      })
      assert.equal(commands.length - before, 1)
      assert.deepEqual([result.width, result.height], [240, 320])
      assert.equal(result.durationMs, 1000)
      const summary = await ffmpeg.getMediaSummary(result.output)
      assert.deepEqual(
        [summary.video?.width, summary.video?.height],
        [240, 320]
      )
      near(summary.durationMs, 1000, 120)
      assert.equal(summary.audioTracks.length, 1)
    })

    it('handles a silent video', async () => {
      const result = await ffmpeg.editVideo(portrait, file('fast.mp4'), {
        ...software,
        speed: 2,
      })
      const summary = await ffmpeg.getMediaSummary(result.output)
      near(summary.durationMs, 1000, 100)
      assert.equal(summary.audioTracks.length, 0)
    })

    it('draws a watermark where and when asked', async () => {
      const { output } = await ffmpeg.addWatermark(
        black,
        { image: logo, position: 'bottomRight', scale: 0.25, startMs: 2000 },
        file('watermarked.mp4'),
        software
      )
      const corner = await brightness(output, '80:40:224:184')
      assert.ok(corner[5]! < 20, `corner before: ${corner[5]}`)
      assert.ok(corner[30]! > 200, `corner after: ${corner[30]}`)
      const elsewhere = await brightness(output, '80:40:0:0')
      assert.ok(elsewhere[30]! < 20, `elsewhere: ${elsewhere[30]}`)
    })

    const subtitles = {
      skip: / subtitles /.test(filters) ? false : 'this ffmpeg has no libass',
    }

    it('draws text without any file', subtitles, async () => {
      const { output } = await ffmpeg.addText(
        black,
        [
          {
            text: "It's 100% [ok]; a:b, {c} \\N\nline 2",
            position: 'top',
            fontSize: 40,
            endMs: 2000,
          },
          { text: 'box', position: 'bottomLeft', backgroundColor: '#FF0000' },
        ],
        file('text.mp4'),
        software
      )
      const top = await brightness(output, '320:120:0:0')
      assert.ok(top[5]! > 20, `text missing: ${top[5]}`)
      assert.ok(top[30]! < 18, `text still there: ${top[30]}`)
      const box = await brightness(output, '100:60:0:180')
      assert.ok(box[30]! > 18, `box missing: ${box[30]}`)
    })

    it('burns subtitles, in time with a trimmed video', subtitles, async () => {
      const srt = file("it's [subs]: 1, 2.srt")
      writeFileSync(srt, '1\n00:00:02,000 --> 00:00:03,000\nHELLO SUBTITLES\n')
      const plain = await ffmpeg.burnSubtitles(
        black,
        srt,
        file('burned.mp4'),
        software
      )
      const frames = await brightness(plain.output)
      assert.ok(frames[10]! < 16.1 && frames[25]! > 16.5, frames.join(' '))

      const trimmed = await ffmpeg.editVideo(black, file('burned-cut.mp4'), {
        ...software,
        startMs: 1500,
        subtitles: {
          path: pathToFileURL(srt).href,
          style: { Fontsize: 40, PrimaryColour: '&H00FFFFFF' },
        },
      })
      const cut = await brightness(trimmed.output)
      // Shown from 2 s to 3 s of the source, so 0.5 s to 1.5 s here.
      assert.ok(cut[2]! < 17 && cut[10]! > 17 && cut[20]! < 17, cut.join(' '))
    })

    it('joins matching clips losslessly and others by encoding', async () => {
      const same = await ffmpeg.concatVideos([clip, clip], file('same.mp4'))
      assert.equal(same.mode, 'copy')
      near((await ffmpeg.getMediaSummary(same.output)).durationMs, 12_000, 200)

      const mixed = await ffmpeg.concatVideos(
        [clip, pathToFileURL(portrait).href, clip],
        file('mixed.mp4'),
        software
      )
      assert.equal(mixed.mode, 'reencode')
      const summary = await ffmpeg.getMediaSummary(mixed.output)
      near(summary.durationMs, 14_000, 200)
      assert.deepEqual(
        [summary.video?.width, summary.video?.height],
        [640, 360]
      )
      assert.equal(summary.audioTracks.length, 1)
    })

    it('extracts audio in the format of the extension', async () => {
      for (const [name, codec] of [
        ['sound.m4a', 'aac'],
        ['sound.mp3', 'mp3'],
        ['sound.wav', 'pcm_s16le'],
        ['sound.flac', 'flac'],
      ] as const) {
        const { output } = await ffmpeg.extractAudio(clip, file(name), {
          startMs: 1000,
          endMs: 3000,
        })
        const summary = await ffmpeg.getMediaSummary(output)
        assert.equal(summary.audioTracks[0]?.codec, codec)
        near(summary.durationMs, 2000, 120)
      }
      await assert.rejects(
        ffmpeg.extractAudio(portrait, file('none.mp3')),
        (error: InstanceType<typeof ffmpeg.MunimFfmpegError>) =>
          error.code === 'NO_AUDIO_STREAM'
      )
      await assert.rejects(ffmpeg.extractAudio(clip, file('x.xyz')), TypeError)
    })

    it('replaces, mixes and loops audio without encoding video', async () => {
      const short = file('short.wav')
      await generate(short, 'sine=f=880:d=1:r=44100[a]', '[a]')
      for (const options of [
        { loop: true },
        { mode: 'mix', originalVolume: 0.2 },
      ] as const) {
        const { output } = await ffmpeg.addAudio(
          clip,
          short,
          file('scored.mp4'),
          options
        )
        const summary = await ffmpeg.getMediaSummary(output)
        near(summary.durationMs, 6000, 150)
        assert.equal(summary.audioTracks.length, 1)
        const { rms } = await ffmpeg.getWaveform(output, { samples: 6 })
        assert.ok(rms[4]! > 0.01, `silent after the clip: ${rms}`)
      }
    })

    it('measures a waveform', async () => {
      const source = file('levels.wav')
      await generate(
        source,
        "sine=f=440:d=4:r=44100,volume='if(lt(t,2),0,4)':eval=frame[a]",
        '[a]'
      )
      const waveform = await ffmpeg.getWaveform(source, { samples: 40 })
      assert.equal(waveform.peaks.length, 40)
      assert.equal(waveform.intervalMs, 100)
      assert.equal(waveform.peaks[5], 0)
      near(waveform.peaks[30], 0.5, 0.02)
      near(waveform.rms[30], 0.354, 0.02)
      const part = await ffmpeg.getWaveform(source, {
        samples: 10,
        startMs: 2500,
        endMs: 3500,
      })
      assert.ok(part.peaks.every((peak) => peak > 0.45))
    })

    it('creates animated images', async () => {
      const formats = [
        'anim.gif',
        'anim.png',
        ...(/ libwebp_anim /.test(encoders) ? ['anim.webp'] : []),
      ]
      for (const name of formats) {
        const result = await ffmpeg.createAnimatedImage(clip, file(name), {
          startMs: 1000,
          endMs: 3000,
          fps: 10,
          maxWidth: 160,
          speed: 2,
          plays: 1,
        })
        assert.deepEqual([result.width, result.height], [160, 90])
        assert.equal(result.durationMs, 1000)
        const bytes = readFileSync(result.output)
        const magic = bytes.subarray(0, 12).toString('latin1')
        assert.match(magic, /^GIF89a|^\x89PNG|^RIFF....WEBP/s)
        if (name.endsWith('.gif')) {
          // A GIF that plays once has no loop extension.
          assert.ok(!bytes.includes('NETSCAPE2.0'))
        }
        if (name.endsWith('.webp')) {
          assert.ok(bytes.includes('ANMF'), 'the WebP is not animated')
        }
      }
    })

    it('takes thumbnails, one or many', async () => {
      const single = await ffmpeg.createThumbnail(clip, file('one.jpg'), {
        timeMs: 99_000,
        maxWidth: 200,
      })
      assert.deepEqual([single.width, single.height], [200, 112])
      if (/ libwebp /.test(encoders)) {
        await ffmpeg.createThumbnail(clip, file('one.webp'))
        const magic = readFileSync(file('one.webp')).subarray(0, 12)
        assert.match(magic.toString('latin1'), /^RIFF....WEBP$/s)
      }
      const many = await ffmpeg.createThumbnails(
        clip,
        (index) => file(`frame-${index}.png`),
        { count: 3, maxHeight: 90 }
      )
      assert.deepEqual(
        many.map((frame) => Math.round(frame.timeMs / 100)),
        [10, 30, 50]
      )
      assert.ok(many.every((frame) => existsSync(frame.path)))
    })

    it('builds a thumbnail strip', async () => {
      const strip = await ffmpeg.createThumbnailStrip(clip, file('strip.jpg'), {
        count: 5,
        columns: 3,
        maxTileWidth: 128,
      })
      assert.deepEqual(
        [strip.columns, strip.rows, strip.tileWidth, strip.tileHeight],
        [3, 2, 128, 72]
      )
      const { video } = await ffmpeg.getMediaSummary(strip.path)
      assert.deepEqual([video?.width, video?.height], [384, 144])
    })

    it('packages HLS by copying and with several renditions', async () => {
      const copied = await ffmpeg.createHls(clip, file('hls copy'), {
        segmentSeconds: 2,
      })
      assert.ok(copied.copied)
      assert.match(readFileSync(copied.playlist, 'utf8'), /source\/index\.m3u8/)

      const encoded = await ffmpeg.createHls(
        clip,
        pathToFileURL(file('hls ladder')).href,
        {
          ...software,
          segmentSeconds: 2,
          segmentType: 'fmp4',
          renditions: [{ maxHeight: 360 }, { maxHeight: 180 }],
        }
      )
      const master = readFileSync(encoded.playlist, 'utf8')
      assert.match(master, /RESOLUTION=640x360/)
      assert.match(master, /RESOLUTION=320x180/)
      assert.equal(encoded.variants.length, 2)
      for (const variant of encoded.variants) {
        const playlist = readFileSync(variant.playlist, 'utf8')
        assert.equal(playlist.match(/#EXTINF:2\.0/g)?.length, 3, playlist)
      }
      near(
        (await ffmpeg.getMediaSummary(encoded.playlist)).durationMs,
        6000,
        200
      )
    })

    it('encodes AV1', { skip: !/ libsvtav1 /.test(encoders) }, async () => {
      const result = await ffmpeg.compressVideo(portrait, file('av1.mp4'), {
        ...software,
        codec: 'av1',
      })
      assert.equal(result.encoder, 'libsvtav1')
      const { video } = await ffmpeg.getMediaSummary(result.output)
      assert.equal(video?.codec, 'av1')
    })

    it('reports cancellation', async () => {
      await assert.rejects(
        ffmpeg.editVideo(clip, file('cancelled.mp4'), {
          ...software,
          speed: 0.05,
          onSessionCreated: (id) => setTimeout(() => ffmpeg.cancel(id), 50),
        }),
        (error: InstanceType<typeof ffmpeg.MunimFfmpegError>) =>
          error.code === 'CANCELLED'
      )
    })
  }
)
