"""Split songs into one 8-channel 24-bit / 48 kHz WAV each.
Channels: 1-2 drums, 3-4 bass, 5-6 vocals, 7-8 other.
Usage: .venv/bin/python split8.py SONG [SONG...]
"""
import sys
from pathlib import Path
import numpy as np, soundfile as sf, torch, torchaudio
from demucs.apply import apply_model
from demucs.audio import AudioFile
from demucs.pretrained import get_model

ORDER = ["drums", "bass", "vocals", "other"]
model = get_model("htdemucs").eval()
out = Path("stems_8ch"); out.mkdir(exist_ok=True)

for song in map(Path, sys.argv[1:]):
    wav = AudioFile(song).read(streams=0, samplerate=model.samplerate, channels=model.audio_channels)
    ref = wav.mean(0)
    x = (wav - ref.mean()) / ref.std()
    with torch.no_grad():
        src = apply_model(model, x[None], device="cpu", shifts=1, split=True, overlap=0.25, progress=True)[0]
    src = src * ref.std() + ref.mean()
    src = torch.cat([src[model.sources.index(n)] for n in ORDER])   # (8, samples)
    src = torchaudio.functional.resample(src, model.samplerate, 48000, lowpass_filter_width=64, rolloff=0.95)
    gain = min(1.0, 0.999 / src.abs().max().item())                 # one gain for all stems
    path = out / f"{song.stem}.wav"
    sf.write(path, (src * gain).numpy().T, 48000, format="WAVEX", subtype="PCM_24")
    print(f"{path}  gain {20 * np.log10(gain):.1f} dB")
