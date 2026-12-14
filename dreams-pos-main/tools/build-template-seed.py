import json
import re
from html.parser import HTMLParser
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "data" / "template-seed.json"
IMAGE_EXTENSIONS = {".gif", ".jpeg", ".jpg", ".png", ".webp"}


def field_name(value, index):
    value = re.sub(r"[^a-z0-9]+", "_", value.strip().lower()).strip("_")
    return value or "column_" + str(index + 1)


class TableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.active = False
        self.depth = 0
        self.current_row = None
        self.current_cell = None
        self.rows = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "table":
            if not self.active and "datanew" in attributes.get("class", "").split():
                self.active = True
                self.depth = 1
            elif self.active:
                self.depth += 1
            return

        if not self.active:
            return
        if tag == "tr":
            self.current_row = []
        elif tag in ("td", "th") and self.current_row is not None:
            self.current_cell = {"text": [], "images": []}
        elif tag == "img" and self.current_cell is not None:
            source = attributes.get("src", "").strip()
            if source:
                self.current_cell["images"].append(source)

    def handle_data(self, data):
        if self.current_cell is not None:
            self.current_cell["text"].append(data)

    def handle_endtag(self, tag):
        if not self.active:
            return
        if tag in ("td", "th") and self.current_cell is not None:
            text = " ".join(" ".join(self.current_cell["text"]).split())
            self.current_row.append(
                {"text": text, "images": self.current_cell["images"]}
            )
            self.current_cell = None
        elif tag == "tr" and self.current_row is not None:
            if self.current_row:
                self.rows.append(self.current_row)
            self.current_row = None
        elif tag == "table":
            self.depth -= 1
            if self.depth == 0:
                self.active = False


def extract_page(path, assets):
    parser = TableParser()
    parser.feed(path.read_text(encoding="utf-8"))
    if len(parser.rows) < 2:
        return []

    headers = parser.rows[0]
    columns = []
    for index, cell in enumerate(headers):
        label = cell["text"]
        if label:
            columns.append((index, label, field_name(label, index)))

    records = []
    for row_index, cells in enumerate(parser.rows[1:], start=1):
        data = {}
        pictures = []
        for index, label, name in columns:
            if label.strip().lower() == "action" or index >= len(cells):
                continue
            cell = cells[index]
            if cell["text"]:
                data[name] = cell["text"]
            for source in cell["images"]:
                path_value = Path(source.replace("\\", "/"))
                if path_value.is_absolute() or ".." in path_value.parts:
                    continue
                relative = path_value.as_posix()
                if not relative.startswith("assets/"):
                    continue
                if not (ROOT / relative).is_file():
                    continue
                pictures.append(relative)
                assets.add(relative)
        if data or pictures:
            records.append(
                {
                    "id": path.stem + ":" + str(row_index),
                    "data": data,
                    "pictures": sorted(set(pictures)),
                }
            )
    return records


def main():
    assets = set()
    pages = []
    for path in sorted(ROOT.glob("*.html")):
        records = extract_page(path, assets)
        if records:
            pages.append({"page": path.stem, "records": records})

    for path in (ROOT / "assets" / "img" / "product").glob("*"):
        if path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS:
            assets.add(path.relative_to(ROOT).as_posix())

    seed = {
        "version": 1,
        "pages": pages,
        "assets": sorted(assets),
    }
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(
        json.dumps(seed, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(
        "Wrote {} page groups, {} records, and {} image assets to {}".format(
            len(pages),
            sum(len(page["records"]) for page in pages),
            len(assets),
            OUTPUT.relative_to(ROOT),
        )
    )


if __name__ == "__main__":
    main()
