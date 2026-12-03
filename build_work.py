#!/usr/bin/env python3
"""Build three example design pages for the portfolio section of the
kendrickbuilds.com.au site.

These are SAMPLES, not client work. So they deliberately carry no phone
number and no Google rating: a fake business with a fake 4.8 stars is exactly
the kind of thing that reads as a lie the moment someone looks. The demo
business is plainly named as an example.

Reuses the same renderer that builds the real client previews, so what the
portfolio shows is genuinely what the pipeline produces.
"""
import sys, json, html
from pathlib import Path

PIPE = Path("/home/macpro/selfhost-consulting/pipeline")
sys.path.insert(0, str(PIPE))

from designs import DESIGNS, HEAD, BOOK_JS, MOTION_JS, ribbon_work  # noqa: E402

OUT = Path("/home/macpro/selfhost-consulting/site/work")
OUT.mkdir(parents=True, exist_ok=True)

# No phone, no rating -> the renderers fall back to honest wording
# ("Get in touch", "Local workshop in ...").
DEMO = {
    "name": "Example Motors",
    "suburb": "Canning Vale",
    "suburb_search": "Canning Vale",
    "addr": "Canning Vale WA 6155",
    "phone": "",
    "tel": "",
    "rating": "",
    "reviews": "",
    "has_phone": False,
}

meta = []
for key, label, desc, css, bodyfn in DESIGNS:
    page = (
        HEAD.format(title=f"{DEMO['name']} — {DEMO['suburb']}", css=css,
                    ribbon=ribbon_work())
        + bodyfn(DEMO)
        + f'\n<footer>&copy; 2026 {DEMO["name"]}, {DEMO["suburb"]} WA. Example design, not a real business.</footer>\n'
        + f"<script>{BOOK_JS}</script>\n<script>{MOTION_JS}</script>\n"
        + "</body></html>"
    )
    (OUT / f"{key}.html").write_text(page)
    meta.append({"key": key, "label": label, "desc": desc, "bytes": len(page)})
    print(f"{key}: {label} — {len(page)} bytes")

(OUT / "work.json").write_text(json.dumps(meta, indent=1))
