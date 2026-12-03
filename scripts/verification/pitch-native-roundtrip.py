"""Edit copies of native Pitch exports, then reopen their tables, charts and linked workbooks."""
import argparse
import hashlib
import re
import runpy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import load_workbook
from pptx import Presentation
from pptx.chart.data import CategoryChartData


def verify(source, workdir, gate):
    before = hashlib.sha256(source.read_bytes()).digest()
    deck = Presentation(source)
    changes = []
    for page, slide in enumerate(deck.slides):
        for index, shape in enumerate(slide.shapes):
            if shape.has_table:
                cells = [(r, c, cell.text) for r, row in enumerate(shape.table.rows) if r
                         for c, cell in enumerate(row.cells) if c and cell.text.strip()]
                # Pure numbers first, then measured values with units. Qualitative matrices have text cells only.
                cell = next((v for v in cells if re.fullmatch(r'[\d.,]+%?', v[2])), None)
                cell = cell or next((v for v in cells if re.match(r'^\d', v[2])), None)
                r, c, original = cell or cells[0]
                value = re.sub(r'\d+(?:\.\d+)?', lambda m: str(float(m[0]) + 1), original, count=1) if cell else original + '（复核）'
                assert value != original
                shape.table.cell(r, c).text = value
                changes.append((page, index, 'table', (r, c, value)))
            if shape.has_chart:
                chart = shape.chart
                categories = [category.label for category in chart.plots[0].categories]
                data = CategoryChartData()
                data.categories = categories
                expected = []
                for series in chart.series:
                    values = list(series.values)
                    pos = next(i for i, v in enumerate(values) if isinstance(v, (int, float)))
                    values[pos] = round(values[pos] + 1.25, 6)
                    expected.append((series.name, values))
                    data.add_series(series.name, values)
                chart.replace_data(data)
                changes.append((page, index, 'chart', (categories, expected)))
    output = workdir / source.name
    deck.save(output)
    reopened = Presentation(output)
    for page, index, kind, expect in changes:
        shape = reopened.slides[page].shapes[index]
        if kind == 'table':
            r, c, value = expect
            assert shape.table.cell(r, c).text == value
            continue
        labels, series = expect
        chart = shape.chart
        assert [c.label for c in chart.plots[0].categories] == labels
        book = load_workbook(BytesIO(chart.part.chart_workbook.xlsx_part.blob), data_only=True)
        assert len(chart.series) == len(series)
        for xml, reopened_series, (name, values) in zip(chart._chartSpace.xpath('.//c:ser'), chart.series, series):
            assert reopened_series.name == name and list(reopened_series.values) == values
            for key, expected in [('cat', labels), ('val', values)]:
                formula = xml.xpath('./c:' + key + '/*/c:f')[0].text
                sheet, address = formula.rsplit('!', 1)
                cells = book[sheet.strip("'")][address.replace('$', '')]
                assert [cell.value for row in cells for cell in row] == expected
        book.close()
    check = gate['compare'](gate['inspect'](source), gate['inspect'](output))
    assert not check['failures'], check['failures']
    assert hashlib.sha256(source.read_bytes()).digest() == before
    counts = [sum(item[2] == kind for item in changes) for kind in ('table','chart')]
    print(f'{source.name}: {len(deck.slides)} 页，{counts[0]} 表，{counts[1]} 图及工作簿；编辑重开通过')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('originals', nargs='+', type=Path)
    args = parser.parse_args()
    gate = runpy.run_path(str(Path(__file__).with_name('presenton-editability.py')))
    with TemporaryDirectory() as temp:
        for source in args.originals:
            verify(source, Path(temp), gate)
