#!/usr/bin/env python3
"""Altegio's Excel export (.xls) as plain rows in a JSON file.

    python tools/altegio-xls-to-json.py <in.xls> <out.json>

Needs Python 3 and xlrd (`pip install xlrd`): Altegio gives old-format .xls
files (BIFF), which nothing in this project's Node modules reads.

Writes {"format": "altegio-xls-rows", "version": 1, "rows": [[...], ...]}:
the first sheet's rows exactly as they are, header rows included. A text
cell is a string, a number is a float (a phone arrives as 37255500001.0), a
date cell is "YYYY-MM-DD HH:MM:SS" and an empty cell is "".
tools/import-altegio.mjs reads the result (docs/launch.md, «Altegio import»).

The exports hold real clients and this repository is public: both files
must be outside it, and the helper refuses anything else. It prints the
number of rows and columns, never a cell.
"""
import json
import os
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FORMAT = "altegio-xls-rows"
VERSION = 1

# xlrd's cell types (xlrd.XL_CELL_*); the numbers are part of its API
TEXT, NUMBER, DATE, BOOLEAN = 1, 2, 3, 4


def _within(root, full):
    try:
        root = os.path.normcase(root)
        return os.path.commonpath([os.path.normcase(full), root]) == root
    except ValueError:  # another drive
        return False


def inside_repo(path, repo=REPO):
    """Is the file in this repository? As the path is written, or behind a link or a junction
    (git adds what a junction in the repository leads to), as tools/import-altegio.mjs reads it."""
    return _within(os.path.abspath(repo), os.path.abspath(path)) or _within(os.path.realpath(repo), os.path.realpath(path))


def cell_value(ctype, value, as_datetime):
    """One cell as JSON keeps it."""
    if ctype == TEXT:
        return value
    if ctype == NUMBER:
        return float(value)
    if ctype == DATE:
        try:
            return as_datetime(value).strftime("%Y-%m-%d %H:%M:%S")
        except Exception:  # a date Excel itself cannot show
            return float(value)
    if ctype == BOOLEAN:
        return "1" if value else "0"
    return ""  # empty, blank, error


def sheet_rows(sheet, as_datetime):
    """Every row of the sheet, every row as wide as the sheet."""
    return [
        [cell_value(sheet.cell_type(r, c), sheet.cell_value(r, c), as_datetime) for c in range(sheet.ncols)]
        for r in range(sheet.nrows)
    ]


def read_rows(path):
    try:
        import xlrd
    except ImportError:
        sys.exit("This helper needs xlrd: pip install xlrd")
    # Altegio's files trip xlrd's strict check of the file's inner directory; their sheet reads fine
    with open(os.devnull, "w") as quiet:
        book = xlrd.open_workbook(path, ignore_workbook_corruption=True, logfile=quiet)
        sheet = book.sheet_by_index(0)
        return sheet_rows(sheet, lambda v: xlrd.xldate_as_datetime(v, book.datemode))


def main(argv):
    # a file named in Cyrillic on a console that has no such letters: show it escaped, do not crash
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    if len(argv) != 3:
        sys.exit("Usage: python tools/altegio-xls-to-json.py <in.xls> <out.json>")
    src, out = argv[1], argv[2]
    for path in (src, out):
        if inside_repo(path):
            sys.exit(
                f"{os.path.basename(path)} is inside this repository. The exports hold real clients "
                "and the repository is public: keep both files outside it."
            )
    if not os.path.isfile(src):
        sys.exit(f"No such file: {os.path.basename(src)}")
    rows = read_rows(src)
    with open(out, "w", encoding="utf-8", newline="\n") as f:
        json.dump({"format": FORMAT, "version": VERSION, "rows": rows}, f, ensure_ascii=False)
    print(f"{len(rows)} rows, {max((len(r) for r in rows), default=0)} columns -> {os.path.basename(out)}")


if __name__ == "__main__":
    main(sys.argv)
