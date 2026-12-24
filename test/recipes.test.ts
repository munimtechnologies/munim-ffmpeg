import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  animatedImageArguments,
  assColor,
  audioCodecForPath,
  compressArguments,
  concatListUri,
  defaultVideoBitrateKbits,
  editGraph,
  editedSize,
  encoderArguments,
  escapeFilterValue,
  fitWithin,
  hlsArguments,
  isHardwareEncoder,
  jpegQualityScale,
  overlayFilter,
  parseWaveform,
  progressFraction,
  remainingMs,
  resolveRange,
  stillImageArguments,
  tempoFilters,
  textOverlayScript,
  thumbnailArguments,
} from '../src/recipes.ts'

describe('fitWithin', () => {
  it('scales down to fit the box, keeping the aspect ratio', () => {
    assert.deepEqual(fitWithin(3840, 2160, 1280, 1280), {
      width: 1280,
      height: 720,
    })
    assert.deepEqual(fitWithin(1080, 1920, 1280, 1280), {
      width: 720,
      height: 1280,
    })
  })

  it('never upscales', () => {
    assert.deepEqual(fitWithin(640, 480, 1920, 1080), {
      width: 640,
      height: 480,
    })
  })

  it('rounds down to even sizes, staying inside the box', () => {
    assert.deepEqual(fitWithin(641, 361), { width: 640, height: 360 })
    assert.deepEqual(fitWithin(1920, 1080, 853), { width: 852, height: 478 })
  })
})

describe('encoders', () => {
  it('recognises hardware encoders', () => {
    assert.ok(isHardwareEncoder('h264_videotoolbox'))
    assert.ok(isHardwareEncoder('hevc_mediacodec'))
    assert.ok(!isHardwareEncoder('libopenh264'))
  })

  it('feeds MediaCodec NV12 and tags HEVC for Apple players', () => {
    assert.deepEqual(encoderArguments('h264_mediacodec', 'h264'), [
      '-c:v',
      'h264_mediacodec',
      '-pix_fmt',
      'nv12',
    ])
    assert.deepEqual(encoderArguments('hevc_videotoolbox', 'hevc'), [
      '-c:v',
      'hevc_videotoolbox',
      '-pix_fmt',
      'yuv420p',
      '-tag:v',
      'hvc1',
    ])
  })

  it('picks a bitrate from the picture size', () => {
    assert.equal(defaultVideoBitrateKbits(1280, 720, 30, 'h264'), 1935)
    assert.ok(
      defaultVideoBitrateKbits(1280, 720, 30, 'hevc') <
        defaultVideoBitrateKbits(1280, 720, 30, 'h264')
    )
    assert.equal(defaultVideoBitrateKbits(16, 16, 30, 'h264'), 300)
    assert.equal(defaultVideoBitrateKbits(7680, 4320, 120, 'h264'), 40000)
    assert.equal(
      defaultVideoBitrateKbits(1280, 720, Number.NaN, 'h264'),
      defaultVideoBitrateKbits(1280, 720, 30, 'h264')
    )
  })
})

describe('compressArguments', () => {
  const base = {
    input: '/in.mov',
    output: '/out.mp4',
    encoder: 'h264_videotoolbox',
    codec: 'h264' as const,
    videoBitrateKbits: 2000,
    audio: 'aac' as const,
    audioBitrateKbits: 128,
    hardwareDecoding: true,
    faststart: true,
  }

  it('builds a hardware command', () => {
    assert.deepEqual(
      compressArguments({ ...base, size: { width: 1280, height: 720 } }),
      [
        '-y',
        '-hide_banner',
        '-hwaccel',
        'videotoolbox',
        '-i',
        '/in.mov',
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-vf',
        'scale=1280:720',
        '-c:v',
        'h264_videotoolbox',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        '2000k',
        '-movflags',
        '+faststart',
        '/out.mp4',
      ]
    )
  })

  it('drops or copies audio and skips optional parts', () => {
    const silent = compressArguments({
      ...base,
      encoder: 'libopenh264',
      audio: 'none',
      hardwareDecoding: false,
      faststart: false,
      frameRate: 24,
    })
    assert.ok(silent.includes('-an'))
    assert.ok(!silent.includes('-hwaccel'))
    assert.ok(!silent.includes('-vf'))
    assert.ok(!silent.includes('-movflags'))
    assert.deepEqual(silent.slice(-3), ['-r', '24', '/out.mp4'])

    const copied = compressArguments({ ...base, audio: 'copy' })
    assert.deepEqual(copied.slice(8, 12), ['-map', '0:a:0?', '-c:a', 'copy'])
  })
})

describe('thumbnails', () => {
  it('seeks before the input and writes one frame', () => {
    assert.deepEqual(
      thumbnailArguments({
        input: '/in.mp4',
        output: '/thumb.jpg',
        timeSeconds: 1.5,
        size: { width: 320, height: 180 },
        quality: 0.8,
      }),
      [
        '-y',
        '-hide_banner',
        '-ss',
        '1.500',
        '-i',
        '/in.mp4',
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=320:180',
        '-q:v',
        '8',
        '-update',
        '1',
        '/thumb.jpg',
      ]
    )
  })

  it('omits JPEG quality for PNG', () => {
    const png = thumbnailArguments({
      input: '/in.mp4',
      output: '/thumb.png',
      timeSeconds: 0,
      quality: 0.8,
    })
    assert.ok(!png.includes('-q:v'))
  })

  it('maps quality onto the JPEG scale', () => {
    assert.equal(jpegQualityScale(1), 2)
    assert.equal(jpegQualityScale(0), 31)
    assert.equal(jpegQualityScale(5), 2)
  })
})

describe('progressFraction', () => {
  it('is the share of the duration written so far', () => {
    assert.equal(progressFraction(5000, 10), 0.5)
    assert.equal(progressFraction(12000, 10), 1)
    assert.equal(progressFraction(5000, undefined), undefined)
    assert.equal(progressFraction(5000, 0), undefined)
  })
})

describe('remainingMs', () => {
  it('divides what is left by the speed so far', () => {
    assert.equal(remainingMs(4000, 10, 2), 3000)
    assert.equal(remainingMs(12000, 10, 2), 0)
    // FFmpeg reports no speed until it has written something.
    assert.equal(remainingMs(0, 10, -1), undefined)
    assert.equal(remainingMs(4000, undefined, 2), undefined)
  })
})

describe('filter graphs', () => {
  it('escapes for both parsing passes', () => {
    assert.equal(
      escapeFilterValue("/a b/it's [1], 2:3;4\\5"),
      "/a b/it\\\\\\'s \\[1\\]\\, 2\\\\:3\\;4\\\\\\\\5"
    )
    assert.equal(escapeFilterValue('/plain/path-1.srt'), '/plain/path-1.srt')
  })

  it('places overlays and limits when they show', () => {
    assert.equal(overlayFilter({ image: 'a.png' }), 'overlay=x=W-w-16:y=H-h-16')
    assert.equal(
      overlayFilter({
        image: 'a.png',
        position: 'top',
        margin: 8,
        startMs: 500,
        endMs: 1500,
      }),
      "overlay=x=(W-w)/2:y=8:enable='between(t,0.500,1.500)'"
    )
    assert.equal(
      overlayFilter({ image: 'a.png', position: 'center', startMs: 500 }),
      "overlay=x=(W-w)/2:y=(H-h)/2:enable='gte(t,0.500)'"
    )
  })

  it('chains tempo changes outside 0.5 to 2', () => {
    assert.deepEqual(tempoFilters(1), [])
    assert.deepEqual(tempoFilters(1.5), ['atempo=1.5'])
    assert.deepEqual(tempoFilters(5), ['atempo=2', 'atempo=2', 'atempo=1.25'])
    assert.deepEqual(tempoFilters(0.25), ['atempo=0.5', 'atempo=0.5'])
  })

  it('orders edits and keeps subtitles on the source clock', () => {
    const { graph, filtersAudio } = editGraph(
      {
        startMs: 1500,
        crop: { x: 10, y: 20, width: 300, height: 200 },
        rotate: 270,
        flipVertical: true,
        speed: 2,
        volume: 0.5,
        subtitles: { path: '/s.srt', style: { Fontsize: 20, Bold: 1 } },
      },
      { width: 100, height: 150 },
      true,
      true
    )
    assert.equal(
      graph,
      '[0:v:0]crop=300:200:10:20,transpose=cclock,vflip,scale=100:150,setsar=1,' +
        'setpts=PTS+1.500/TB,subtitles=filename=/s.srt:force_style=Fontsize=20\\,Bold=1,' +
        'setpts=PTS-1.500/TB,setpts=PTS/2[v];[0:a:0]atempo=2,volume=0.5[a]'
    )
    assert.ok(filtersAudio)
  })

  it('passes video through and skips audio it does not have', () => {
    const size = { width: 100, height: 100 }
    assert.deepEqual(editGraph({ volume: 2 }, size, false, false), {
      graph: '[0:v:0]null[v]',
      filtersAudio: false,
    })
  })

  it('swaps the size when rotated and rejects a crop outside the video', () => {
    const source = { width: 1920, height: 1080 }
    assert.deepEqual(editedSize(source, { rotate: 90 }), {
      width: 1080,
      height: 1920,
    })
    assert.throws(
      () =>
        editedSize(source, {
          crop: { x: 1000, y: 0, width: 1000, height: 10 },
        }),
      RangeError
    )
  })
})

describe('text overlays', () => {
  it('converts colours to ASS order with inverted alpha', () => {
    assert.equal(assColor('#112233'), '&H00332211')
    assert.equal(assColor('#11223380'), '&H7F332211')
    assert.throws(() => assColor('red'), TypeError)
  })

  it('writes a script with keypad alignment and escaped text', () => {
    const script = textOverlayScript(
      [
        {
          text: 'a {b}\nc',
          position: 'topRight',
          bold: true,
          startMs: 61_230,
          endMs: 3_600_000,
        },
      ],
      { width: 1280, height: 720 }
    )
    assert.match(script, /PlayResX: 1280\nPlayResY: 720/)
    assert.match(
      script,
      /Style: T0,sans-serif,36,&H00FFFFFF,.*,-1,0,0,0,100,100,0,0,1,2\.25,0,9,24,24,24,1/
    )
    assert.ok(
      script.includes(
        'Dialogue: 0,0:01:01.23,1:00:00.00,T0,,0,0,0,,a \\{b\\}\\Nc'
      ),
      script
    )
  })
})

describe('time ranges', () => {
  it('clamps to the input and works out the length', () => {
    assert.deepEqual(resolveRange(1000, 9000, 5), {
      startMs: 1000,
      endMs: 5000,
      durationSeconds: 4,
    })
    assert.deepEqual(resolveRange(undefined, undefined, 5), {
      startMs: 0,
      endMs: undefined,
      durationSeconds: 5,
    })
  })

  it('rejects ranges that select nothing', () => {
    assert.throws(() => resolveRange(-1, undefined, 5), RangeError)
    assert.throws(() => resolveRange(2000, 2000, 5), RangeError)
    assert.throws(() => resolveRange(5000, undefined, 5), RangeError)
  })
})

describe('joining', () => {
  it('lists paths with their protocol and quotes them', () => {
    assert.equal(
      concatListUri(["/it's a.mp4", 'https://example.com/b.mp4']),
      "data:text/plain,ffconcat version 1.0\nfile 'file:/it'\\''s a.mp4'\nfile 'https://example.com/b.mp4'\n"
    )
    assert.throws(() => concatListUri(['/a\nb.mp4']), TypeError)
  })
})

describe('audio', () => {
  it('knows the codec of an extension', () => {
    assert.equal(audioCodecForPath('/a/b.M4A'), 'aac')
    assert.equal(audioCodecForPath('/a/b.ogg'), 'opus')
    assert.equal(audioCodecForPath('/a.mp3/b'), undefined)
  })

  it('reads levels, with -inf as silence', () => {
    assert.deepEqual(
      parseWaveform(
        'size=N/A time=00:00:01.00\n' +
          'lavfi.astats.Overall.Peak_level=-inf\nlavfi.astats.Overall.RMS_level=-inf\n' +
          'lavfi.astats.Overall.Peak_level=-6.020600\nlavfi.astats.Overall.RMS_level=-20.000000\n' +
          'lavfi.astats.Overall.Peak_level=0.5\nlavfi.astats.Overall.RMS_level=0\n'
      ),
      { peaks: [0, 0.5, 1], rms: [0, 0.1, 1] }
    )
  })
})

describe('images', () => {
  it('counts GIF repeats after the first play', () => {
    const loop = (plays: number) => {
      const command = animatedImageArguments({
        input: 'a.mp4',
        output: 'a.gif',
        format: 'gif',
        fps: 10,
        size: { width: 100, height: 100 },
        speed: 1,
        plays,
        quality: 1,
      })
      return command[command.indexOf('-loop') + 1]
    }
    assert.deepEqual([0, 1, 3].map(loop), ['0', '-1', '2'])
  })

  it('picks still image options by extension', () => {
    assert.deepEqual(stillImageArguments('a.webp', 0.8), [
      '-c:v',
      'libwebp',
      '-quality',
      '80',
    ])
    assert.ok(stillImageArguments('a.avif', 0.8).includes('-still-picture'))
    assert.deepEqual(stillImageArguments('a.png', 0.8), ['-update', '1'])
  })
})

describe('HLS', () => {
  it('aligns keyframes and names every variant', () => {
    const command = hlsArguments({
      input: 'a.mp4',
      directory: '/out',
      segmentSeconds: 6,
      segmentType: 'mpegts',
      hasAudio: true,
      variants: [
        {
          name: 'high',
          size: { width: 1280, height: 720 },
          videoBitrateKbits: 2000,
        },
        {
          name: 'low',
          size: { width: 640, height: 360 },
          videoBitrateKbits: 500,
        },
      ],
      encoder: 'h264_videotoolbox',
      codec: 'h264',
      frameRate: 29.97,
      audioBitrateKbits: 96,
      hardwareDecoding: true,
    })
    const value = (flag: string) => command[command.indexOf(flag) + 1]
    assert.equal(value('-g'), '180')
    assert.equal(value('-force_key_frames'), 'expr:gte(t,n_forced*6)')
    assert.equal(value('-b:v:1'), '500k')
    assert.equal(value('-var_stream_map'), 'v:0,a:0,name:high v:1,a:1,name:low')
    assert.equal(command.at(-1), '/out/%v/index.m3u8')
  })
})

describe('AV1', () => {
  it('uses fast presets in software', () => {
    assert.ok(encoderArguments('libsvtav1', 'av1').includes('-preset'))
    assert.ok(encoderArguments('libaom-av1', 'av1').includes('realtime'))
    assert.ok(!encoderArguments('av1_mediacodec', 'av1').includes('-preset'))
  })
})
