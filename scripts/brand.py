"""Render the existing ROSario graph artwork. Run with Python and CairoSVG."""
from pathlib import Path
from cairosvg import svg2png

root = Path(__file__).resolve().parents[1]
media = root / "docs/media"
src = root / "frontend/src"
cyan, violet, blue = "#22d3ee", "#b1a2ff", "#659eca"


def svg(w, h, body, view=None):
    box = view or f"0 0 {w} {h}"
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="{box}" role="img" aria-label="ROSario">\n{body}\n</svg>\n'


def mark(primary, accent):
    return f'''<g fill="none" stroke="{primary}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round">
<path d="M22 78V22H56L75 40 56 56H22"/>
<path d="M50 56 77 78" stroke="{accent}"/>
<g fill="{primary}" stroke="none"><circle cx="22" cy="78" r="8"/><circle cx="22" cy="22" r="8"/><circle cx="75" cy="40" r="8"/></g>
<circle cx="77" cy="78" r="8" fill="{accent}" stroke="none"/></g>'''


dark = mark(cyan, violet)
light = mark("#0e7490", "#5940ba")
for theme, icon in [("dark", dark), ("light", light)]:
    (media / f"mark-{theme}.svg").write_text(svg(100, 100, icon, "8 8 84 84"))
(src / "mark.svg").write_bytes((media / "mark-dark.svg").read_bytes())
(src / "favicon.svg").write_text(svg(100, 100, '<rect width="100" height="100" rx="22" fill="#090e17"/>' + dark))


def graph():
    rings = [f'<circle r="{r}" fill="none" stroke="#40536d" stroke-dasharray="4 7"/>'
             for r in (75, 136, 202, 263)]
    for i, color in enumerate([cyan, violet, blue] * 2):
        rings.append(f'''<g transform="rotate({i*60+15})" fill="{color}">
<path d="M0 0H107L166 -55H270 M107 0L175 64H275" stroke="{color}" stroke-width="2" opacity=".65" fill="none"/>
<circle cx="107" r="8"/><circle cx="166" cy="-55" r="5"/><circle cx="175" cy="64" r="5"/></g>''')
    return "\n".join(rings)


def signals():
    layers = ["""<style>
@keyframes travel { from { stroke-dashoffset: 45 } to { stroke-dashoffset: -365 } }
@keyframes orbit { to { stroke-dashoffset: -44 } }
@keyframes beacon { 0%, 100% { opacity: .14 } 50% { opacity: .65 } }
.signal { stroke-dasharray: 26 410; animation: travel 4s linear infinite; }
.halo { animation: beacon 3s ease-in-out infinite; }
circle[stroke-dasharray] { animation: orbit 9s linear infinite; }
@media (prefers-reduced-motion: reduce) {
  .signal, .halo, circle[stroke-dasharray] { animation: none; }
  .signal { display: none; }
}
</style>"""]
    for i, color in enumerate([cyan, violet, blue] * 2):
        delay = f"animation-delay:-{i * 73 % 400 / 100}s"
        layers.append(f'''<g transform="rotate({i*60+15})" fill="none" stroke="{color}" stroke-linecap="round">
<circle class="halo" style="{delay}" cx="107" r="13" opacity=".25" stroke-width="3"/>
<path class="signal" style="{delay}" d="M0 0H107L166 -55H270 M0 0H107L175 64H275" stroke-width="9" opacity=".25"/>
<path class="signal" style="{delay}" d="M0 0H107L166 -55H270 M0 0H107L175 64H275" stroke="#ecfeff" stroke-width="2.5"/>
</g>''')
    return "\n".join(layers)


def banner(h, tag, animate=False):
    y = h // 2
    return svg(1280, h, f'''<defs>
<linearGradient id="bg"><stop stop-color="#090e17"/><stop offset="1" stop-color="#103849"/></linearGradient>
<pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.25" fill="#64869c" opacity=".32"/></pattern>
</defs>
<rect width="1280" height="{h}" fill="url(#bg)"/><rect x="675" width="605" height="{h}" fill="url(#grid)"/>
<g transform="translate(60 {y-103}) scale(1.48)">{dark}</g>
<g font-family="Inter, Lato, Arial, sans-serif">
<text x="237" y="{y+9}" font-weight="bold" font-size="110" letter-spacing="-3" fill="#ecfeff">ROSario</text>
<text x="88" y="{y+86}" font-size="32" fill="#cffafe">{tag}</text>
</g>
<g transform="translate(1004 {y})">{graph()}{signals() if animate else ""}
<path d="M-50 -29V29L0 58 50 29V-29L0 -58Z" stroke="{cyan}" fill="#111827" stroke-width="3"/>
<g transform="translate(-41 -41) scale(.82)">{dark}</g></g>''')


en = "Robotics security  ·  ROS 1 + ROS 2"
for lang, tag in [("", en), (".es", "Seguridad robótica  ·  ROS 1 + ROS 2")]:
    (media / f"banner{lang}.svg").write_text(banner(336, tag))
    (media / f"banner-motion{lang}.svg").write_text(banner(336, tag, animate=True))
svg2png(bytestring=banner(640, en).encode(), write_to=str(media / "social-preview.png"))
(src / "brand-graph.svg").write_text(svg(600, 600, graph(), "-300 -300 600 600"))
