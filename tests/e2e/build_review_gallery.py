"""Build one self-contained review page from the matrix screenshot artifacts."""
import base64
from collections import defaultdict
from html import escape
from pathlib import Path
import sys


if len(sys.argv) != 3 or sys.argv[1] != "--approved-matrix":
    raise SystemExit("Usage: build_review_gallery.py --approved-matrix CAPTURE_ROOT")
root = Path(sys.argv[2])
target = Path(__file__).resolve().parent / "gallery" / "index.html"
expected = {engine + "-" + size for engine in ("chromium", "firefox", "webkit")
            for size in ("desktop", "ipad", "pixel7")}
directories = {p.name for p in root.iterdir() if p.is_dir()}
if directories != expected:
    raise SystemExit("An approved gallery requires the nine exact browser and viewport folders")
expected_screens = {"hyperdrive", "cql", "failover", "import", "cosmic", "ask"}
for directory in root.iterdir():
    if not directory.is_dir():
        continue
    if {p.stem for p in directory.glob("*.png")} != expected_screens:
        raise SystemExit(f"Incomplete screenshot set for {directory.name}")
    findings = directory / "visual-findings.txt"
    if findings.is_file() and findings.read_text(encoding="utf-8").strip():
        raise SystemExit(f"Unresolved visual findings for {directory.name}")
screens = defaultdict(list)
findings = []
for artifact in sorted(root.iterdir()):
    if not artifact.is_dir():
        continue
    for png in sorted(artifact.glob("*.png")):
        screens[png.stem].append((artifact.name, base64.b64encode(png.read_bytes()).decode("ascii")))
    report = artifact / "visual-findings.txt"
    if report.is_file() and report.stat().st_size:
        findings.append((artifact.name, report.read_text(encoding="utf-8")))
parts = ['<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
         '<title>Sandbox screenshot review</title><style>body{font:16px/1.5 system-ui;margin:24px} section{display:grid;'
         'grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px} figure{margin:0;padding:12px;'
         'border:1px solid #bbb} img{max-width:100%;height:auto} pre{white-space:pre-wrap}</style>',
         '<h1>Sandbox screenshot review</h1>']
if not screens:
    parts.append('<p>No screenshots were collected. Inspect the matrix jobs for setup or backend failures.</p>')
for screen, images in sorted(screens.items()):
    parts.append(f'<h2>{escape(screen)}</h2><section aria-label="{escape(screen)} screenshots">')
    for label, image in images:
        parts.append(f'<figure><figcaption>{escape(label)}</figcaption><img alt="{escape(screen)} on {escape(label)}" '
                     f'src="data:image/png;base64,{image}"></figure>')
    parts.append('</section>')
if findings:
    parts.append('<h2>Layout, accessibility and baseline findings</h2>')
    for label, report in findings:
        parts.append(f'<h3>{escape(label)}</h3><pre>{escape(report)}</pre>')
parts.append('</html>')
target.write_text('\n'.join(parts), encoding='utf-8')
