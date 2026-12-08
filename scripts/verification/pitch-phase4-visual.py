#!/usr/bin/env python3
"""Export and check the Phase 4 stress fixtures. Requires Poppler and Pillow."""

import argparse
from collections import Counter
from io import BytesIO
import json
import os
from pathlib import Path, PurePosixPath
import posixpath
import re
import subprocess
import tempfile
import unicodedata
from xml.etree import ElementTree
from zipfile import ZipFile

from PIL import Image, ImageDraw, ImageFont, ImageStat


ROOT = Path(__file__).resolve().parents[2]
SUITE = "src/lib/pitch-v2/__tests__/phase4-stress.test.ts"
SHEETS = (
    (("01-short", "五字开场"), ("02-internal-quarter", "内部季报"), ("08-english", "英文高管简报")),
    (("03-law-bid", "律所选址竞标演练"), ("04-leasing-agency", "招商代理演练"),
     ("05-single", "单楼推介演练"), ("05-unmatched", "冷门楼未命中")),
    (("06-market", "北京市场季报"), ("07-project-review", "大客户年度复盘"),
     ("09-urgent", "四页急件 · 楼宇数据为演练输入"), ("10-skipped", "跳过访谈后回填")),
)
NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}


def capture(*args):
    return subprocess.check_output(args, text=True, cwd=ROOT)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_copy(text, manifest, label):
    compact = re.sub(r"\s+", "", unicodedata.normalize("NFKC", text))
    for value in manifest["required"]:
        require(re.sub(r"\s+", "", unicodedata.normalize("NFKC", value)) in compact, f"{label} is missing {value}")
    forbidden = manifest.get("forbidden")
    if forbidden:
        # The manifest uses a JS word-boundary for English names within CJK copy.
        require(not re.search(forbidden, text, re.I | re.ASCII), f"{label} has forbidden copy")
    if manifest.get("english"):
        require(not re.search(r"[\u3400-\u9fff\U00020000-\U0002fa1f]", text), f"{label} contains Chinese")


def check_pdf(pdf, manifest, rendered):
    count = len(manifest["pages"])
    extracted = capture("pdftotext", "-raw", pdf, "-").rstrip("\f").split("\f")
    require(len(extracted) == count and all(page.strip() for page in extracted), f"{pdf.name}: missing page text")
    check_copy("\n".join(extracted), manifest, pdf.name)
    dimensions = Counter()
    for row in capture("pdfimages", "-list", pdf).splitlines()[2:]:
        page, _, kind, width, height, *_ = row.split()
        require(int(width) > 0 and int(height) > 0, f"{pdf.name}: zero-size image on page {page}")
        if kind == "image":
            dimensions[int(page)] += 1

    rendered.mkdir()
    subprocess.run(["pdftoppm", "-r", "144", "-png", pdf, rendered / "page"], check=True)
    page_files = sorted(rendered.glob("page-*.png"))
    require(len(page_files) == count, f"{pdf.name}: raster page count differs from deck")
    for index, (item, image) in enumerate(zip(manifest["pages"], page_files), 1):
        check_copy(extracted[index - 1], {"required": manifest.get("pageRequired", {}).get(item["id"], [])}, f"{pdf.name} #{index}")
        require(dimensions[index] == item["images"], f"{pdf.name}: missing embedded image on page {index}")
        with Image.open(image) as bitmap:
            require(bitmap.size == (1920, 1080), f"{image}: unexpected image dimensions {bitmap.size}")
            # Checks a blank light or dark canvas without mistaking white margins for blank pages.
            luminance = bitmap.convert("L")
            require(ImageStat.Stat(luminance).stddev[0] > 3, f"{image}: blank rendered page")
    return page_files


def check_native(pptx, manifest):
    slides = manifest["pages"]
    with ZipFile(pptx) as archive:
        names = archive.namelist()
        size = ElementTree.fromstring(archive.read("ppt/presentation.xml")).find("p:sldSz", NS)
        slide_width, slide_height = int(size.attrib["cx"]), int(size.attrib["cy"])
        require(len([name for name in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", name)]) == len(slides),
                f"{pptx.name}: unexpected native slide count")
        full_text = []
        for index, item in enumerate(slides, 1):
            xml = ElementTree.fromstring(archive.read(f"ppt/slides/slide{index}.xml"))
            copy = " ".join(node.text or "" for node in xml.findall(".//a:t", NS))
            require(copy.strip(), f"{pptx.name}: no editable text on slide {index}")
            full_text.append(copy)
            boxes = [shape.find("p:spPr/a:xfrm", NS) for shape in xml.findall(".//p:sp", NS)
                     if any(node.text for node in shape.findall(".//a:t", NS))]
            boxes += xml.findall(".//p:graphicFrame/p:xfrm", NS)
            for transform in boxes:
                offset, span = transform.find("a:off", NS), transform.find("a:ext", NS)
                x, y = int(offset.attrib["x"]), int(offset.attrib["y"])
                w, h = int(span.attrib["cx"]), int(span.attrib["cy"])
                # Allow one EMU for point-to-OOXML rounding.
                require(min(x, y) >= 0 and min(w, h) > 0 and x + w <= slide_width + 1 and y + h <= slide_height + 1,
                        f"{pptx.name}: content frame outside slide {index}")
            pics = xml.findall(".//p:pic", NS)
            require(len(pics) == item["images"], f"{pptx.name}: missing picture on slide {index}")
            if not pics:
                continue
            rels = ElementTree.fromstring(archive.read(f"ppt/slides/_rels/slide{index}.xml.rels"))
            targets = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels}
            for pic in pics:
                blip = pic.find(".//a:blip", NS)
                target = targets[blip.attrib[f"{{{NS['r']}}}embed"]]
                path = posixpath.normpath(str(PurePosixPath("ppt/slides", target)))
                with Image.open(BytesIO(archive.read(path))) as media:
                    require(min(media.size) > 0, f"{pptx.name}: zero-size asset {path}")
                    media.verify()
                extent = pic.find("./p:spPr/a:xfrm/a:ext", NS)
                require(min(int(extent.attrib["cx"]), int(extent.attrib["cy"])) > 0,
                        f"{pptx.name}: zero-size image frame on slide {index}")
                if manifest.get("english"):
                    description = pic.find("./p:nvPicPr/p:cNvPr", NS).get("descr", "")
                    check_copy(description, {"required": [], "english": True}, pptx.name)
        for name in names:
            if re.fullmatch(r"ppt/charts/chart\d+\.xml", name):
                data = ElementTree.fromstring(archive.read(name))
                full_text.extend(node.text or "" for node in data.findall(".//{*}v"))
        check_copy("\n".join(full_text), manifest, pptx.name)


def make_sheet(path, tiles):
    tile_w = 1280
    tile_h = 720
    margin = 30
    label_h = 54
    width = tile_w * 2 + margin * 3
    height = ((len(tiles) + 1) // 2) * (tile_h + margin + label_h) + margin
    sheet = Image.new("RGB", (width, height), "#e5ecf2")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.truetype(str(ROOT / "private/chart-fonts/NotoSansSC-PdfRegular.ttf"), 26)
    for index, (image, caption) in enumerate(tiles):
        x = margin + index % 2 * (tile_w + margin)
        y = margin + index // 2 * (tile_h + label_h + margin)
        draw.text((x, y + 5), caption, fill="#102d48", font=font)
        with Image.open(image) as slide:
            sheet.paste(slide.resize((tile_w, tile_h), Image.Resampling.LANCZOS), (x, y + label_h))
    sheet.save(path, quality=94, subsampling=0)


def run(out):
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".render-", dir=out) as work:
        staging = Path(work)
        subprocess.run([ROOT / "node_modules/.bin/vitest", "run", SUITE], check=True, cwd=ROOT,
                       env={**os.environ, "PITCH_PHASE4_ARTIFACT_DIR": work})
        report = ["# PPT Studio 第四阶段出图核验", "",
                  "楼宇报价、纪要与客户名称采用离线业务夹具。市场租金与空置率回放仓库内高力正式研报披露值。",
                  "PNG 为实际 PDF 导出页，PPTX 检查原生文字、图表及嵌入图片。", ""]
        total = 0
        for index, group in enumerate(SHEETS, 1):
            tiles = []
            report.extend((f"## sheet-{index}.jpg", ""))
            for name, label in group:
                manifest = json.loads((staging / f"{name}.json").read_text())
                require(not any(issue["kind"] in {"missing-photo", "text-overflow"} for issue in manifest["audit"]),
                        f"{name}: deck audit failed")
                page_files = check_pdf(staging / f"{name}.pdf", manifest, staging / name)
                check_native(staging / f"{name}.pptx", manifest)
                total += len(page_files)
                for slide_id in manifest["highlights"]:
                    number = next(i for i, page in enumerate(manifest["pages"]) if page["id"] == slide_id)
                    path = page_files[number]
                    tiles.append((path, f"{label} · 第 {number + 1} 页"))
                    report.append(f"- {label} · [{manifest['pages'][number]['title']}]({name}/{path.name})")
            report.append("")
            make_sheet(staging / f"sheet-{index}.jpg", tiles)
        (staging / "index.md").write_text("\n".join(report), encoding="utf-8")
        for path in staging.iterdir():
            if path.is_dir():
                directory = out / path.name
                directory.mkdir(exist_ok=True)
                for old in directory.glob("page-*.png"):
                    old.unlink()
                for page in path.iterdir():
                    page.replace(directory / page.name)
            else:
                path.replace(out / path.name)
    decks = sum(len(group) for group in SHEETS)
    print(f"{decks} paired exports and {total} rendered pages passed. Read {out / 'index.md'}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("/tmp/ppt-studio-phase4-visual"))
    run(parser.parse_args().output.resolve())
