import sounddevice as sd
import scipy.io.wavfile as wav
from faster_whisper import WhisperModel

MODEL_SIZE = "small"
SAMPLE_RATE = 16000
RECORD_SECONDS = 10

print("Loading Whisper...")

model = WhisperModel(
    MODEL_SIZE,
    device="cpu",
    compute_type="int8"
)

print("Whisper ready.")
print()
print("You have 10 seconds. Speak now...")

audio = sd.rec(
    int(RECORD_SECONDS * SAMPLE_RATE),
    samplerate=SAMPLE_RATE,
    channels=1,
    dtype="int16"
)

sd.wait()

wav.write(
    "command.wav",
    SAMPLE_RATE,
    audio
)

print("Recording finished.")
print("Transcribing...")

segments, info = model.transcribe(
    "command.wav",
    language="en",
    vad_filter=True
)

result = ""

for segment in segments:
    result += segment.text + " "

result = result.strip()

print()
print("You said:")
print(result)