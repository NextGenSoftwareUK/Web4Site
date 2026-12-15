"""Build the WEB4 review gallery from the approved Playwright baselines."""
import argparse
from html import escape
from pathlib import Path
import re


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scenario", help="Playwright scenario used in the approved run")
    parser.add_argument("run_id", help="Approved OASIS Actions run ID")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9-]+", args.scenario) or not re.fullmatch(r"[1-9][0-9]*", args.run_id):
        parser.error("Provide the exact scenario and a numeric Actions run ID")

    root = Path(__file__).resolve().parent
    scopes = [f"{engine}-{size}" for engine in ("chromium", "firefox", "webkit")
              for size in ("desktop", "ipad", "pixel7")]
    screens = {"hyperdrive": "HyperDrive Live", "cql": "CQL Playground",
               "failover": "Failover & Replication", "import": "Import Your Data",
               "cosmic": "COSMIC ORM", "ask": "Ask Your Data"}
    for scope in scopes:
        directory = root / "__screenshots__" / f"{args.scenario}-{scope}"
        if {image.stem for image in directory.glob("*.png")} != set(screens):
            parser.error(f"Incomplete approved baseline set in {directory.name}")

    run_url = f"https://github.com/NextGenSoftwareUK/OASIS/actions/runs/{args.run_id}"
    parts = ["<!doctype html>", '<html lang="en">', '<meta charset="utf-8">',
             '<meta name="viewport" content="width=device-width,initial-scale=1">',
             "<title>WEB4 sandbox screenshot review</title>",
             "<style>body{font:16px/1.5 system-ui;margin:24px} section{display:grid;"
             "grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px} "
             "figure{margin:0;padding:12px;border:1px solid #bbb} img{max-width:100%;height:auto}</style>",
             "<h1>WEB4 sandbox screenshot review</h1>",
             f'<p><a href="{run_url}">Approved CI run {args.run_id}</a></p>']
    for key, screen in screens.items():
        label = escape(screen)
        parts.append(f'<h2>{label}</h2><section aria-label="{label} screenshots">')
        for scope in scopes:
            image = f"../__screenshots__/{args.scenario}-{scope}/{key}.png"
            parts.append(f'<figure><figcaption>{scope}</figcaption><img loading="lazy" '
                         f'alt="{label} on {scope}" src="{image}"></figure>')
        parts.append("</section>")
    parts.append("</html>")
    (root / "gallery" / "index.html").write_text("\n".join(parts) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
