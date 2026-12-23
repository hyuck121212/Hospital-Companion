"""학습에 쓰지 않은 다른 합성기(Windows 기본 음성 Microsoft Heami)로 평가 명령을 읽힌다. 특정 합성기에만 맞춰졌는지 보는 세트다.
음성 파일은 배포하지 않는다. Windows에서만 돈다: python -m ml.heami"""
import json
import pathlib
import random
import subprocess

from .commands import corpus
from .tts import number_words

ROOT = pathlib.Path(__file__).resolve().parents[1]
PS = r"""
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice('Microsoft Heami Desktop')
$f = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)
foreach ($r in (Get-Content -Raw -Encoding UTF8 $args[0] | ConvertFrom-Json)) { $s.Rate = $r.rate; $s.SetOutputToWaveFile((Join-Path $args[1] $r.file), $f); $s.Speak($r.say) }
$s.Dispose()
"""
d = ROOT / "ml/audio/heami"; d.mkdir(parents=True, exist_ok=True)
rows = corpus("test", 4); random.Random(3).shuffle(rows)
rows = [dict(r, file=f"{i:04d}.wav", rate=random.Random(i).choice([-4, -2, 0]), say=number_words(r["text"])) for i, r in enumerate(rows[:120])]
(d / "index.json").write_text(json.dumps(rows, ensure_ascii=False), encoding="utf-8")
(d / "say.ps1").write_text(PS, encoding="utf-8-sig")
subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(d / "say.ps1"), str(d / "index.json"), str(d)], check=True)
print(len(list(d.glob("*.wav"))))
