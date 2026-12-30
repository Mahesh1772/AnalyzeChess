From [Kitten TTS 2 Nano](https://huggingface.co/KittenML/kitten-tts-2-nano) by KittenML, commit
`0843ae614780b04e4260c91b601e374c4b81250d`, Apache-2.0 (see `LICENSE`).

- `vocab.json`: unchanged.
- `max.bin`: the voice "Max", taken out of `voices_en.npz` as plain little-endian 32-bit floats, 510 rows of 256.

The model itself (17 MB) is downloaded from the same commit when someone chooses the natural voice: see `js/voice-worker.js`.
