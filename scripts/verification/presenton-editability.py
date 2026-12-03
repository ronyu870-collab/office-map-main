"""Compare native PowerPoint objects page by page on a same-content round trip."""

import argparse
import json
import posixpath
import re
import sys
from collections import Counter
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
NS = {
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
    "x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": OFFICE,
}
RID = "{%s}id" % OFFICE


def relationships(package, part):
    directory, name = posixpath.split(part)
    relfile = posixpath.join(directory, "_rels", name + ".rels")
    if relfile not in package.namelist():
        return {}
    by_id = {}
    for rel in ET.fromstring(package.read(relfile)):
        if rel.get("TargetMode") == "External":
            continue
        target = posixpath.normpath(posixpath.join(directory, rel.attrib["Target"])).lstrip("/")
        by_id[rel.attrib["Id"]] = (rel.attrib["Type"], target)
    return by_id


def linked_part(relations, node, kind):
    actual_kind, target = relations.get(node.get(RID), (None, None))
    return target if actual_kind == OFFICE + "/" + kind else None


def has_data_workbook(package, chart_part, chart):
    if chart.find(".//c:plotArea", NS) is None:
        return False
    data = chart.find("c:externalData", NS)
    if data is None:
        return False
    embedded = linked_part(relationships(package, chart_part), data, "package")
    if not embedded or embedded not in package.namelist():
        return False
    with ZipFile(BytesIO(package.read(embedded))) as workbook:
        root = ET.fromstring(workbook.read("xl/workbook.xml"))
        sheets = relationships(workbook, "xl/workbook.xml")
        for sheet in root.findall("x:sheets/x:sheet", NS):
            target = linked_part(sheets, sheet, "worksheet")
            if target:
                xml = ET.fromstring(workbook.read(target))
                if xml.find(".//x:sheetData/x:row/x:c/x:v", NS) is not None:
                    return True
    return False


def inspect(filename):
    pages = []
    with ZipFile(filename) as package:
        part = "ppt/presentation.xml"
        slides = ET.fromstring(package.read(part)).findall("p:sldIdLst/p:sldId", NS)
        links = relationships(package, part)
        for slide in slides:
            slide_part = linked_part(links, slide, "slide")
            if not slide_part:
                raise ValueError("幻灯片缺少内部关系")
            xml = ET.fromstring(package.read(slide_part))
            text = "".join(node.text or "" for node in xml.findall(".//p:sp/p:txBody//a:t", NS))
            frames = xml.findall(".//p:graphicFrame/a:graphic/a:graphicData", NS)
            tables = [table for frame in frames for table in frame.findall("a:tbl", NS)]
            charts = [node for frame in frames for node in frame.findall("c:chart", NS)]
            slide_links = relationships(package, slide_part)
            chart_parts = [linked_part(slide_links, node, "chart") for node in charts]
            chart_parts = [part for part in chart_parts if part and part in package.namelist()]
            trees = [(part, ET.fromstring(package.read(part))) for part in chart_parts]
            categories = []
            for _, chart in trees:
                category = chart.find(".//c:ser/c:cat", NS)
                if category is not None:
                    points = sorted(category.findall(".//c:pt", NS), key=lambda node: int(node.get("idx", "0")))
                    categories.append(tuple(point.findtext("c:v", "", NS) for point in points))
            pages.append({
                "native_text": int(bool(text.strip())),
                "native_chinese": int(bool(re.search(r"[\u3400-\u9fff]", text))),
                "tables": sum(table.find("a:tr/a:tc", NS) is not None for table in tables),
                "charts": len(chart_parts),
                "charts_with_workbook": sum(has_data_workbook(package, part, chart) for part, chart in trees),
                "category_labels": categories,
            })
    if not pages:
        raise ValueError("演示文稿没有幻灯片")
    return pages


def totals(pages):
    counts = Counter()
    for page in pages:
        counts.update({key: value for key, value in page.items() if key != "category_labels"})
    return dict(counts)


def layout_chart_categories(item):
    if isinstance(item, list):
        for child in item:
            yield from layout_chart_categories(child)
    elif isinstance(item, dict):
        if item.get("type") == "chart":
            yield tuple(str(value) for value in item.get("categories", []))
        for key in ("elements", "components", "children", "child"):
            if key in item:
                yield from layout_chart_categories(item[key])


def compare_categories(expected, observed, page, field, failures):
    expected = Counter(labels for labels in expected if labels)
    missing = sum((expected - Counter(observed)).values())
    if missing:
        failures.append({"page": page, "field": field, "unmatched_charts": missing})


def compare(source, exported, layouts=None):
    failures = []
    if len(source) != len(exported):
        failures.append({"field": "pages", "expected": len(source), "actual": len(exported)})
    if layouts is not None:
        if not isinstance(layouts, list):
            raise ValueError("导入布局缺少 layouts 数组")
        if len(layouts) != len(source):
            failures.append({"field": "imported_pages", "expected": len(source), "actual": len(layouts)})
        for page_number, (page, layout) in enumerate(zip(source, layouts), 1):
            compare_categories(page["category_labels"], layout_chart_categories(layout),
                               page_number, "imported_categories", failures)
    for page_number, (before, after) in enumerate(zip(source, exported), 1):
        required = {**before, "charts_with_workbook": before["charts"]}
        labels = required.pop("category_labels")
        compare_categories(labels, after["category_labels"], page_number, "exported_categories", failures)
        for field, expected in required.items():
            if after[field] < expected:
                failures.append({"page": page_number, "field": field, "expected": expected, "actual": after[field]})
    return {"pages": [len(source), len(exported)], "source": totals(source),
            "export": totals(exported), "failures": failures}


def main():
    parser = argparse.ArgumentParser(description="逐页核对同内容 PPTX 的原生对象、图表工作簿和分类标签。排版、数值及编辑重开须另验。")
    parser.add_argument("source", type=Path, help="原稿 PPTX")
    parser.add_argument("export", type=Path, help="同内容重导出的 PPTX")
    parser.add_argument("--raw-layouts", type=Path, help="Presenton 的 pptx-to-json 输出 presentation.json")
    args = parser.parse_args()
    try:
        layouts = json.loads(args.raw_layouts.read_text(encoding="utf-8"))["layouts"] if args.raw_layouts else None
        result = compare(inspect(args.source), inspect(args.export), layouts)
    except (OSError, BadZipFile, KeyError, ET.ParseError, ValueError) as error:
        print(f"PPTX 读取失败：{error}", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if result["failures"] else 0


if __name__ == "__main__":
    sys.exit(main())
