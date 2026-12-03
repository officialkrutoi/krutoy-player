import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "runtime"))

import ctranslate2
import pykakasi
import sentencepiece


def translate(model_dir, texts):
    source = sentencepiece.SentencePieceProcessor(model_file=str(model_dir / "source.spm"))
    target = sentencepiece.SentencePieceProcessor(model_file=str(model_dir / "target.spm"))
    model = ctranslate2.Translator(str(model_dir), device="cpu", compute_type="int8", intra_threads=2)
    tokens = [source.encode(text, out_type=str) + ["</s>"] for text in texts]
    results = model.translate_batch(tokens, beam_size=3, max_batch_size=24, max_decoding_length=80)
    return [target.decode(item.hypotheses[0]) for item in results]


def main():
    cache_file = Path(sys.argv[1])
    titles = list(dict.fromkeys(json.load(sys.stdin)))
    try:
        cache = json.loads(cache_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}

    missing = [title for title in titles if title not in cache]
    if missing:
        readings = pykakasi.kakasi()
        english = translate(ROOT / "models" / "ja-en", missing)
        russian = translate(ROOT / "models" / "en-ru", english)
        for title, en, ru in zip(missing, english, russian):
            parts = readings.convert(title)
            roman = [" ".join(part[style] for part in parts) for style in ("hepburn", "kunrei")]
            cache[title] = list(dict.fromkeys(value for value in [en, ru, *roman] if value.strip()))
        cache_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = cache_file.with_suffix(f".{os.getpid()}.tmp")
        temporary.write_text(json.dumps(cache, ensure_ascii=False), encoding="utf-8")
        temporary.replace(cache_file)
    json.dump({title: cache[title] for title in titles}, sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
