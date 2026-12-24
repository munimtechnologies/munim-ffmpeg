## [0.11.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.10.1...v0.11.0) (2026-12-24)

### ✨ Features

* **binaries:** FFmpeg 9.1 with WebP and SVT-AV1 encoding ([43bf424](https://github.com/munimtechnologies/munim-ffmpeg/commit/43bf424e5f20729269f94eb083e5c49570c82ada))
* helpers to trim, join, edit, watermark, caption and stream video ([811fdc5](https://github.com/munimtechnologies/munim-ffmpeg/commit/811fdc5ef90b9aeff3d47fd7824169defd3edc0e))

### 🛠️ Other changes

* **deps:** patch vulnerable dev dependencies (undici) ([#17](https://github.com/munimtechnologies/munim-ffmpeg/issues/17)) ([03c2e07](https://github.com/munimtechnologies/munim-ffmpeg/commit/03c2e074d454ada3994a7d9ac2be55013b103810))
* **deps:** React Native 0.88.2, Expo 58.1.5 and semantic-release 26 ([895b48c](https://github.com/munimtechnologies/munim-ffmpeg/commit/895b48c88c7cf12031e84ab0cd7e5b638293a694))

## [0.10.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.10.0...v0.10.1) (2026-11-17)

### 🐛 Bug Fixes

* **ios:** disable FreeType HVF driver and check iOS slices link against podspec frameworks ([#18](https://github.com/munimtechnologies/munim-ffmpeg/issues/18)) ([94f8480](https://github.com/munimtechnologies/munim-ffmpeg/commit/94f84805ac488a3cb57032b859189a07c657088c))

## [0.10.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.9.2...v0.10.0) (2026-11-16)

### ✨ Features

* compressVideo, createThumbnail, command strings, content:// URIs, per-session cancel and batched logs ([2505cd9](https://github.com/munimtechnologies/munim-ffmpeg/commit/2505cd9f9f345cbf343355edbfcc99e68dd59a7c))

### 🐛 Bug Fixes

* **android:** convert JNI modified UTF-8 in the FFmpeg bridge ([e458bad](https://github.com/munimtechnologies/munim-ffmpeg/commit/e458bad8ea8a42ce74a9a580dea02cd390ca6791))

### 🛠️ Other changes

* **binaries:** bump bundled native libraries to their latest releases ([8ddf2f8](https://github.com/munimtechnologies/munim-ffmpeg/commit/8ddf2f8551fcaf29dac582ca98c1921a57150abd))
* **deps:** React Native 0.88.1, Nitro 0.37.2, Expo 58.0.25 and CI example builds ([a818991](https://github.com/munimtechnologies/munim-ffmpeg/commit/a81899124f19b40c011cde3e9e0746001dd6cb9e))

## [0.9.2](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.9.1...v0.9.2) (2026-10-17)

### 🐛 Bug Fixes

* extract the FFmpeg binaries on Windows ([df675b0](https://github.com/munimtechnologies/munim-ffmpeg/commit/df675b0e9361a83354ca282d05201107bdb85b0f))

## [0.9.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.9.0...v0.9.1) (2026-10-17)

### 🐛 Bug Fixes

* accept react-native-nitro-modules 0.36.5 again ([445d6ee](https://github.com/munimtechnologies/munim-ffmpeg/commit/445d6ee1539719d637da16aa3f66edcc07b2fa0f)), closes [margelo/nitro#1573](https://github.com/margelo/nitro/issues/1573)

## [0.9.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.8.1...v0.9.0) (2026-10-17)

### ✨ Features

* React Native 0.88, Nitro Modules 0.37.1 and Expo SDK 58 ([#15](https://github.com/munimtechnologies/munim-ffmpeg/issues/15)) ([17d197d](https://github.com/munimtechnologies/munim-ffmpeg/commit/17d197dc9568e5c96e09ebddd422632c0a3b2795))

### 🐛 Bug Fixes

* ignore cancel() for finished sessions and document cancel/state behaviour ([#14](https://github.com/munimtechnologies/munim-ffmpeg/issues/14)) ([8a2864c](https://github.com/munimtechnologies/munim-ffmpeg/commit/8a2864c4199beeba1398bdf602b3063a3db91dc3))

## [0.8.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.8.0...v0.8.1) (2026-10-03)

### 🐛 Bug Fixes

* patch native dependencies and align Android libraries to 16 KB pages ([#13](https://github.com/munimtechnologies/munim-ffmpeg/issues/13)) ([f374d4d](https://github.com/munimtechnologies/munim-ffmpeg/commit/f374d4d78fa7f8f1ce51cfe66e0af9b14d0b1bee))

## [0.8.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.7.1...v0.8.0) (2026-09-19)

### ✨ Features

* pause and resume FFmpeg sessions ([#12](https://github.com/munimtechnologies/munim-ffmpeg/issues/12)) ([46852ea](https://github.com/munimtechnologies/munim-ffmpeg/commit/46852ea1be562c3fd14fa12056fec25473b7d7a3))

### 🛠️ Other changes

* sync package-lock with the release ([47fae81](https://github.com/munimtechnologies/munim-ffmpeg/commit/47fae81873daf83cfcda9c46cfc0a97186c88e4f))

## [0.7.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.7.0...v0.7.1) (2026-09-19)

### 🐛 Bug Fixes

* ship FFmpeg 9.0.2 with patched native dependencies ([afa2080](https://github.com/munimtechnologies/munim-ffmpeg/commit/afa20809f0d5af0d623ffe7c47ea05e38331d215))

### 🛠️ Other changes

* sync package-lock with the release ([86b9218](https://github.com/munimtechnologies/munim-ffmpeg/commit/86b921831a1b7926e62567fa96d38bd865355750))

## [0.7.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.6.0...v0.7.0) (2026-09-05)

### ✨ Features

* type getMediaInformation and add getMediaDuration ([a78e966](https://github.com/munimtechnologies/munim-ffmpeg/commit/a78e9662c5b43979b477733e6ea2b1cbf6a90283))

### 🐛 Bug Fixes

* **android:** run FFmpeg sessions on a dedicated thread pool ([d8346b3](https://github.com/munimtechnologies/munim-ffmpeg/commit/d8346b3c46bb37ea8e8094b9d6772ba6446140e3))

### 🛠️ Other changes

* pin the Nitro peer range and bump the example to Expo 57.0.20 ([734886d](https://github.com/munimtechnologies/munim-ffmpeg/commit/734886d9865d66cd2f328039654f61e73691b1ee)), closes [margelo/nitro#1573](https://github.com/margelo/nitro/issues/1573)
* sync package-lock with the release ([7111e69](https://github.com/munimtechnologies/munim-ffmpeg/commit/7111e698125dda3993a034ff3934c54080c83f88))

## [0.6.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.5.1...v0.6.0) (2026-09-02)

### ✨ Features

* **example:** add an interactive playground to the Expo example ([2f88a31](https://github.com/munimtechnologies/munim-ffmpeg/commit/2f88a319b69b0a5d0bc64c2ccdcdf72eb3c857f9)), closes [#5](https://github.com/munimtechnologies/munim-ffmpeg/issues/5)
* ship one native library per platform and encode AVIF with libaom ([c8210f0](https://github.com/munimtechnologies/munim-ffmpeg/commit/c8210f0b290108ad78d740eca6c87455a115ee4d)), closes [#6](https://github.com/munimtechnologies/munim-ffmpeg/issues/6) [#8](https://github.com/munimtechnologies/munim-ffmpeg/issues/8)

### 📚 Documentation

* document and prove soft subtitle embedding ([b6a5bae](https://github.com/munimtechnologies/munim-ffmpeg/commit/b6a5bae05852723847b516ba485322abbd8f63ff)), closes [#3](https://github.com/munimtechnologies/munim-ffmpeg/issues/3)
* mention soft subtitle embedding in the feature list ([#4](https://github.com/munimtechnologies/munim-ffmpeg/issues/4)) ([fdb7778](https://github.com/munimtechnologies/munim-ffmpeg/commit/fdb777810442e19b32ff6c1c9320587051cfe3cc))

### 🛠️ Other changes

* sync package-lock with the release ([7ea9fce](https://github.com/munimtechnologies/munim-ffmpeg/commit/7ea9fceeebe15a0a71c7c5b6814270f7c5a1c15f))

## [0.5.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.5.0...v0.5.1) (2026-09-01)

### 🐛 Bug Fixes

* keep concurrent sessions' callbacks and logs apart ([b0987d5](https://github.com/munimtechnologies/munim-ffmpeg/commit/b0987d53ad8b6b3707abf75a92d73a3fe605f5d8))

### 📚 Documentation

* correct encoder and TLS notes left over from pre-LGPL builds ([40f0ba6](https://github.com/munimtechnologies/munim-ffmpeg/commit/40f0ba6bb21d7c6adcb4f2c12cc47df152bc2245))

### 🛠️ Other changes

* sync package-lock with the release ([92a4070](https://github.com/munimtechnologies/munim-ffmpeg/commit/92a4070c9f1375c9f21d7351232af53a0d2f0997))

## [0.5.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.4.2...v0.5.0) (2026-09-01)

### ✨ Features

* render subtitles with libass and list muxers, demuxers, filters, and protocols ([b615d90](https://github.com/munimtechnologies/munim-ffmpeg/commit/b615d901a5d2d674fc840004ddd7baa09cb38c63))

### 🐛 Bug Fixes

* reset the global log level before every run ([0d1724a](https://github.com/munimtechnologies/munim-ffmpeg/commit/0d1724a42d1a4c667f377c240cb12d711ad430e5))

### 🛠️ Other changes

* **deps:** force transitive uuid past GHSA-w5hq-g745-h8pq ([697c535](https://github.com/munimtechnologies/munim-ffmpeg/commit/697c5353a740c84fe61ba6862271d7b5c118e20e))
* sync package-lock with the release ([e87d87b](https://github.com/munimtechnologies/munim-ffmpeg/commit/e87d87b831355490f58495ed2b25ff4dd46eef75))

## [0.4.2](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.4.1...v0.4.2) (2026-08-29)

### 📚 Documentation

* verify x86_64 on real hardware, and correct the Gradle note ([b9e4155](https://github.com/munimtechnologies/munim-ffmpeg/commit/b9e41558a3204f0cc05d40858aee8223410104a8))

### 🛠️ Other changes

* sync package-lock with the 0.4.1 release ([8ab433d](https://github.com/munimtechnologies/munim-ffmpeg/commit/8ab433d324eada4906d859847a6d33208385ccbe))

## [0.4.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.4.0...v0.4.1) (2026-08-29)

### 🐛 Bug Fixes

* **android:** stop bundling React Native's TurboModule specs ([26de4d5](https://github.com/munimtechnologies/munim-ffmpeg/commit/26de4d5c107932839335a795e066f9ed6bb8dde4))

### 🛠️ Other changes

* sync package-lock with the 0.4.0 release ([80385c6](https://github.com/munimtechnologies/munim-ffmpeg/commit/80385c63b8719fba0fca0c69cd14cd52b31e673f))

## [0.4.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.3.1...v0.4.0) (2026-08-29)

### ✨ Features

* add libopenh264 so H.264 encoding works without hardware ([2b3d73f](https://github.com/munimtechnologies/munim-ffmpeg/commit/2b3d73fa2bb1443d072d58bf925b5a841e68220f))

### 🛠️ Other changes

* sync package-lock with the 0.3.1 release ([a7ff3ad](https://github.com/munimtechnologies/munim-ffmpeg/commit/a7ff3adcb6a27964559a8269ed62d6aed2b34622))

## [0.3.1](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.3.0...v0.3.1) (2026-08-29)

### 📚 Documentation

* record where 0.3.x is verified, and the emulator encoding limit ([5f1d6a9](https://github.com/munimtechnologies/munim-ffmpeg/commit/5f1d6a9c259f11396f4935761f0da5d66a6f98b4))

### 🛠️ Other changes

* drop the stale ios/vendor ignore rule ([d97293a](https://github.com/munimtechnologies/munim-ffmpeg/commit/d97293ad48c27a9d965d0571c468e276cc21652d))
* sync package-lock with the 0.3.0 release ([90cc964](https://github.com/munimtechnologies/munim-ffmpeg/commit/90cc9646f51995cd75c285c6269e1568d25ee1d2))

## [0.3.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.2.0...v0.3.0) (2026-08-29)

### ✨ Features

* build on FFmpeg 9.0.1 with in-process fftools on both platforms ([1714fcd](https://github.com/munimtechnologies/munim-ffmpeg/commit/1714fcdbf3edb5ab8acf7658ae8117697993772b))
* ship every architecture and download binaries on install ([b837ac3](https://github.com/munimtechnologies/munim-ffmpeg/commit/b837ac3c553960b7424a3b771c17744e9752298f))

### 🛠️ Other changes

* keep the FFmpeg binaries out of the npm tarball ([ecb2cbf](https://github.com/munimtechnologies/munim-ffmpeg/commit/ecb2cbfdb958eddb5f56b90f990517cc053551a2))
* sync package-lock with the 0.2.0 release ([17f9487](https://github.com/munimtechnologies/munim-ffmpeg/commit/17f94876920431df316f3747506c175487aad56c))

## [0.2.0](https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.1.1...v0.2.0) (2026-08-29)

### ✨ Features

* flatten the repository and verify FFmpeg on real devices ([78ebecd](https://github.com/munimtechnologies/munim-ffmpeg/commit/78ebecd97cb6c1d163f7e6f37099d9c73f2501a9))

### 🐛 Bug Fixes

* decode file:// URIs and broaden the device suite to 24 checks ([12f5d02](https://github.com/munimtechnologies/munim-ffmpeg/commit/12f5d023407f412d0a71ac5b8460d5ed1e1f3b2c))

### 📚 Documentation

* hand the changelog over to semantic-release ([a686179](https://github.com/munimtechnologies/munim-ffmpeg/commit/a686179f5435f41c094b4491d29c060a2d1f4abe))

# Changelog

All notable changes to this project will be documented in this file.

This project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Entries from 0.2.0 onwards are generated by semantic-release from Conventional Commit messages; earlier entries were written by hand.

## [0.1.1] - 2026-08-06

### Fixed

- Convert Android FFmpegKit FPS and quality statistics to the `Double` values required by the Nitro callback contract.
- Configure Expo Android builds to select a single shared C++ runtime contributed by React Native and FFmpegKit.

### Documentation

- Expanded the README to match the munim-bluetooth documentation experience.
- Added package badges, navigation, feature categories, and a platform support matrix.
- Added detailed Expo and React Native installation guidance, media-path handling, API signatures, usage recipes, troubleshooting, and native licensing guidance.
- Added the Munim Technologies banner, platform badges, and expanded npm/GitHub discovery tags.
- Documented the bundled Android artifact's GPL-enabled x264/x265 build explicitly.
- Removed GitHub Actions automation in favor of local validation and manual publishing.

## [0.1.0] - 2026-08-06

### Added

- Initial Expo and React Native package scaffold.
- Nitro Module HybridObject implemented in Swift and Kotlin.
- Asynchronous FFmpeg and FFprobe argument execution.
- Log and encoding-statistics callbacks.
- Immediate session-created callbacks for targeted cancellation while work is running.
- Media-information JSON parsing.
- Session cancellation and bundled FFmpeg version reporting.
- Expo config plugin, development example, and native autolinking configuration.

[Unreleased]: https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/munimtechnologies/munim-ffmpeg/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/munimtechnologies/munim-ffmpeg/releases/tag/v0.1.0
