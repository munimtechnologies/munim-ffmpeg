import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  getDisplaySize,
  getFrameRate,
  getMediaDuration,
  getRotation,
  getVideoStream,
  normalizePath,
  summarizeMedia,
} from '../src/media.ts'

describe('normalizePath', () => {
  it('decodes file:// URIs', () => {
    assert.equal(
      normalizePath('file:///data/user/0/app/cache/my%20clip%20%C3%A9.mp4'),
      '/data/user/0/app/cache/my clip é.mp4'
    )
  })

  it('leaves other schemes and plain paths alone', () => {
    for (const value of [
      'content://media/external/video/media/42',
      'https://example.com/a%20b.mp4',
      '/plain/path with spaces.mp4',
      'pipe:1',
    ]) {
      assert.equal(normalizePath(value), value)
    }
  })

  it('keeps a malformed escape as written', () => {
    assert.equal(normalizePath('file:///tmp/100%.mp4'), '/tmp/100%.mp4')
  })
})

describe('stream helpers', () => {
  const portrait = {
    index: 0,
    codec_type: 'video',
    width: 1920,
    height: 1080,
    avg_frame_rate: '30000/1001',
    side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }],
  }

  it('reads rotation from the display matrix or the legacy tag', () => {
    assert.equal(getRotation(portrait), 90)
    assert.equal(getRotation({ index: 0, tags: { rotate: '270' } }), 270)
    assert.equal(getRotation({ index: 0 }), 0)
    assert.equal(
      getRotation({ index: 0, side_data_list: [{ rotation: 180 }] }),
      180
    )
  })

  it('swaps width and height for rotated video', () => {
    assert.deepEqual(getDisplaySize(portrait), { width: 1080, height: 1920 })
    assert.deepEqual(getDisplaySize({ index: 0, width: 640, height: 480 }), {
      width: 640,
      height: 480,
    })
    assert.equal(getDisplaySize({ index: 0 }), undefined)
  })

  it('parses fractional frame rates', () => {
    assert.ok(Math.abs(getFrameRate(portrait)! - 29.97) < 0.01)
    assert.equal(
      getFrameRate({ index: 0, avg_frame_rate: '0/0', r_frame_rate: '25/1' }),
      25
    )
    assert.equal(getFrameRate({ index: 0 }), undefined)
  })

  it('skips cover art when finding the video stream', () => {
    const information = {
      streams: [
        { index: 0, codec_type: 'audio' },
        { index: 1, codec_type: 'video', disposition: { attached_pic: 1 } },
        { index: 2, codec_type: 'video' },
      ],
    }
    assert.equal(getVideoStream(information)?.index, 2)
    assert.equal(getVideoStream({ streams: [] }), undefined)
  })

  it('reads the duration from the format, then the streams', () => {
    assert.equal(getMediaDuration({ format: { duration: '12.5' } }), 12.5)
    assert.equal(
      getMediaDuration({ streams: [{ index: 0, duration: '3.0' }] }),
      3
    )
    assert.equal(getMediaDuration({ format: { duration: 'N/A' } }), undefined)
  })
})

describe('summarizeMedia', () => {
  it('turns the report into numbers and named tracks', () => {
    assert.deepEqual(
      summarizeMedia({
        format: {
          format_name: 'matroska,webm',
          duration: '12.3456',
          size: '1000',
          bit_rate: '128600',
          tags: { title: 'Clip' },
        },
        streams: [
          {
            index: 0,
            codec_type: 'video',
            codec_name: 'hevc',
            profile: 'Main 10',
            width: 1920,
            height: 1080,
            pix_fmt: 'yuv420p10le',
            color_transfer: 'arib-std-b67',
            avg_frame_rate: '30/1',
            side_data_list: [{ rotation: -90 }],
          },
          {
            index: 1,
            codec_type: 'audio',
            codec_name: 'aac',
            sample_rate: '48000',
            channels: 2,
            channel_layout: 'stereo',
            bit_rate: '96000',
            tags: { language: 'eng' },
          },
          { index: 2, codec_type: 'subtitle', codec_name: 'subrip' },
        ],
        chapters: [
          {
            id: 0,
            start_time: '0.000000',
            end_time: '5.500000',
            tags: { title: 'One' },
          },
        ],
      }),
      {
        container: 'matroska,webm',
        durationMs: 12346,
        sizeBytes: 1000,
        bitrateKbits: 129,
        video: {
          codec: 'hevc',
          profile: 'Main 10',
          width: 1080,
          height: 1920,
          rotation: 90,
          frameRate: 30,
          bitrateKbits: undefined,
          pixelFormat: 'yuv420p10le',
          hdr: true,
        },
        audioTracks: [
          {
            codec: 'aac',
            sampleRate: 48000,
            channels: 2,
            channelLayout: 'stereo',
            bitrateKbits: 96,
            language: 'eng',
            title: undefined,
          },
        ],
        subtitleTracks: [
          { codec: 'subrip', language: undefined, title: undefined },
        ],
        chapters: [{ startMs: 0, endMs: 5500, title: 'One' }],
        tags: { title: 'Clip' },
      }
    )
  })

  it('copes with a report that has nothing in it', () => {
    const summary = summarizeMedia({})
    assert.equal(summary.video, undefined)
    assert.equal(summary.durationMs, undefined)
    assert.deepEqual(summary.audioTracks, [])
  })
})
