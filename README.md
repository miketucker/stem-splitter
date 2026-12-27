# stem-splitter

Split a song into drums, bass, vocals and other with HTDemucs, and load the stems
onto a Teenage Engineering SP-1.

**Web app:** https://miketucker.github.io/stem-splitter/ (Chrome or Edge on a computer)

- Splits in the browser. Audio is not uploaded; the page downloads its libraries
  and a ~172 MB model.
- Downloads stems as MP3, WAV, or one 8-channel 24-bit / 48 kHz WAV
  (channels 1-2 drums, 3-4 bass, 5-6 vocals, 7-8 other).
- Loads stems, or an 8-channel WAV, onto an SP-1 over USB. The SP-1 must be running the
  [SP-1 Tape Looper firmware](https://github.com/chattock/sp1-tape-looper). Tracks are stored in mono.
- Loads songs onto an SP-1 running the factory firmware (the "TE firmware" tab), in 24-bit stereo
  stems. Nothing is flashed. This replaces the album on the device.

## Develop

    python3 scripts/serve.py      # serve src/ on http://localhost:8000
    sh scripts/build.sh           # build dist/
    sh scripts/deploy.sh          # publish dist/ to the gh-pages branch

## Command line

Writes one 8-channel WAV per song to `stems_8ch/`. Needs ffmpeg and Python 3.12.

    uv venv --python 3.12 .venv
    uv pip install --python .venv/bin/python -r requirements.txt
    .venv/bin/python split8.py song.mp3

## Credits and licence

- Web app and loader based on [chattock/sp1-tape-looper](https://github.com/chattock/sp1-tape-looper) (MIT).
- Factory song format from [timknapen/SP-1-dev](https://github.com/timknapen/SP-1-dev); transfer
  commands follow the [Solderless](https://solderless.engineering) stem loader.
- The Guide tab (`src/guide/`) redraws Teenage Engineering's instruction cards; the text and
  drawings are theirs and are not covered by this repo's MIT licence.
- Browser separation code from [demucs-web](https://huggingface.co/timcsy/demucs-web-onnx)
  (MIT, see `src/vendor/demucs/LICENSE`).
- Model: [Demucs](https://github.com/facebookresearch/demucs) by Meta.

MIT License, see `LICENSE`. Only split audio you have the right to use.
