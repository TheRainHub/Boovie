"""Short tones packaged like real audiobooks, for scripts/test-parsers.ts.

  chapters.m4b      AAC with a QuickTime chapter track, tags and a cover
  chapters.mp3      ID3v2.4 with CHAP/CTOC chapters and a cover
  track-01…04.mp3   one file per chapter, ID3v2.3 with track numbers

Usage: python3 -I make_audio.py <ffmpeg> <cover.jpg>
"""

import subprocess
import sys
import tempfile
from pathlib import Path

OUT = Path(__file__).parent / "audio"


def main() -> None:
    ffmpeg, cover = sys.argv[1:3]
    OUT.mkdir(exist_ok=True)

    def make(name: str, seconds: float, tags: dict[str, str], codec: list[str], chapters: list[str] = []) -> None:
        meta = [";FFMETADATA1", *(f"{k}={v}" for k, v in tags.items())]
        step = seconds / max(1, len(chapters))
        for i, title in enumerate(chapters):
            meta += ["[CHAPTER]", "TIMEBASE=1/1000", f"START={int(i * step * 1000)}", f"END={int((i + 1) * step * 1000)}", f"title={title}"]
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / "meta.txt"
            file.write_text("\n".join(meta) + "\n", encoding="utf-8")
            subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-f", "lavfi", "-i", f"sine=frequency=330:sample_rate=24000:duration={seconds}",
                            "-i", str(file), "-i", cover, "-map", "0:a", "-map", "2:v", "-map_metadata", "1", "-map_chapters", "1",
                            "-ac", "1", *codec, "-c:v", "mjpeg", "-vf", "scale=400:-2", "-disposition:v", "attached_pic", str(OUT / name)], check=True)

    mp3 = ["-c:a", "libmp3lame", "-b:a", "32k", "-metadata:s:v", "comment=Cover (front)", "-id3v2_version"]
    make("chapters.m4b", 70, {"title": "Пиковая дама", "album": "Пиковая дама", "artist": "Александр Пушкин"},
         ["-c:a", "aac", "-b:a", "32k", "-movflags", "+faststart", "-f", "ipod"],
         ["Глава I", "Глава II", "Глава III", "Глава IV", "Глава V", "Глава VI", "Заключение"])
    make("chapters.mp3", 24, {"title": "Выстрел", "album": "Выстрел", "artist": "Александр Пушкин"}, [*mp3, "4"], ["Глава I", "Глава II"])
    for i, n in enumerate(["I", "II", "III", "IV"], 1):
        make(f"track-{i:02d}.mp3", 5 + i, {"title": f"Глава {n}", "album": "Дама с собачкой", "artist": "Антон Чехов", "track": f"{i}/4"}, [*mp3, "3"])


if __name__ == "__main__":
    main()
