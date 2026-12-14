import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "data" / "template-seed.json"
IMAGE_EXTENSIONS = {".gif", ".jpeg", ".jpg", ".png", ".webp"}


def main():
    seed = json.loads(OUTPUT.read_text(encoding="utf-8"))
    if seed.get("version") != 1 or not isinstance(seed.get("pages"), list):
        raise SystemExit("Unsupported template seed format.")

    assets = set(seed.get("assets", []))
    for page in seed["pages"]:
        for record in page.get("records", []):
            assets.update(record.get("pictures", []))

    for path in (ROOT / "assets" / "img" / "product").glob("*"):
        if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS:
            assets.add(path.relative_to(ROOT).as_posix())

    missing = sorted(path for path in assets if not (ROOT / path).is_file())
    if missing:
        raise SystemExit("Missing template seed assets: " + ", ".join(missing))

    seed["assets"] = sorted(assets)
    OUTPUT.write_text(
        json.dumps(seed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        "Validated {} page groups and {} image assets in {}".format(
            len(seed["pages"]), len(seed["assets"]), OUTPUT.relative_to(ROOT)
        )
    )


if __name__ == "__main__":
    main()
