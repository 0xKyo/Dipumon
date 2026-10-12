"""Procesa las fotos que baja crawler.mjs (dist/fotos/<hash>.png):
  - las convierte a WebP (dist/fotos/<hash>.webp) y borra el PNG
  - genera la silueta de cada una (negra sobre transparente) y todas juntas en dist/siluetas.js
Las fotos tienen fondo blanco de estudio: se marca como fondo lo casi-blanco
conectado con el borde; el resto es la silueta. Uso: python siluetas.py
"""
import base64
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

THRESH = 252  # canal mínimo >= THRESH => "casi blanco"
GRAY_TOL = 10  # tolerancia por canal para fondos no blancos
TORSO_W = 0.6  # fracción del ancho a partir de la cual una fila se considera torso
TORSO_Y = 0.55  # el torso no puede empezar más arriba de esta fracción del alto (evita pelo ancho en primeros planos)
# fotos con fondo en degradé: necesitan un umbral de fondo más bajo
THRESH_OVERRIDE = {}
WEBP_Q = 90  # calidad de las fotos WebP
SRC, SIL_JS = Path("dist/fotos"), Path("dist/siluetas.js")


def silueta(rgb, thresh=THRESH):
    """rgb: array HxWx3 -> máscara booleana HxW (True = persona)."""
    h, w = rgb.shape[:2]
    edge = np.concatenate([rgb[0], rgb[:, 0], rgb[:, -1]]).reshape(-1, 3)
    edge_color = np.median(edge, axis=0)
    if edge_color.min() >= thresh:
        white = rgb.min(axis=2) >= thresh
    else:  # fondo no blanco (p. ej. gris degradé): cercano al color del borde
        white = np.abs(rgb.astype(int) - edge_color).max(axis=2) <= GRAY_TOL
    # fondo = casi-blanco conectado con el borde (se expande desde el borde hasta estabilizar)
    bg = np.zeros_like(white)
    bg[0, :], bg[-1, :], bg[:, 0], bg[:, -1] = white[0, :], white[-1, :], white[:, 0], white[:, -1]
    while True:
        grown = bg.copy()
        grown[1:] |= bg[:-1]; grown[:-1] |= bg[1:]; grown[:, 1:] |= bg[:, :-1]; grown[:, :-1] |= bg[:, 1:]
        grown &= white
        if (grown == bg).all():
            break
        bg = grown
    # silueta = todo lo que no es fondo; la mediana saca ruido y suaviza bordes, y la apertura
    # (erosión + dilatación) elimina líneas finas del borde de la foto y manchitas sueltas
    sil = Image.fromarray((~bg * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
    sil = sil.filter(ImageFilter.MinFilter(7)).filter(ImageFilter.MaxFilter(7))
    solid = np.array(sil) > 0
    # Torso: ropa blanca puede quedar comida por el fondo. Desde que la silueta ocupa >= TORSO_W del
    # ancho, relleno cada fila de lado a lado y no dejo que el torso se angoste hacia abajo.
    rows = np.flatnonzero((solid.sum(axis=1) >= TORSO_W * w) & (np.arange(h) >= TORSO_Y * h))
    if rows.size:
        lo, hi = w, -1
        for y in range(rows[0], h):
            xs = np.flatnonzero(solid[y])
            if xs.size:
                lo, hi = min(lo, xs[0]), max(hi, xs[-1])
            solid[y, lo:hi + 1] = True
    return solid


if __name__ == "__main__":
    # imagenes.json: id -> {foto, silueta} (hashes aleatorios; el nombre del archivo no revela quién es)
    mapa = json.loads(Path("imagenes.json").read_text(encoding="utf-8"))
    por_foto = {m["foto"]: (id_, m["silueta"]) for id_, m in mapa.items()}

    # siluetas ya generadas (para no recalcular las de fotos que ya se convirtieron a WebP)
    sil = {}
    if SIL_JS.exists():
        txt = SIL_JS.read_text(encoding="utf-8")
        sil = json.loads(txt[txt.index("=") + 1:].strip().rstrip(";"))

    nuevas = 0
    for png in sorted(SRC.glob("*.png")):  # fotos recién bajadas por el crawler
        id_, sil_hash = por_foto[png.stem]
        im = Image.open(png).convert("RGB")
        # foto: WebP (mucho más liviana). La silueta se calcula del PNG original, no del WebP con pérdida.
        im.save(SRC / f"{png.stem}.webp", "WEBP", quality=WEBP_Q, method=6)
        solid = silueta(np.array(im), THRESH_OVERRIDE.get(id_, THRESH))
        out = Image.new("RGBA", solid.shape[::-1], (0, 0, 0, 0))
        out.paste((0, 0, 0, 255), mask=Image.fromarray((solid * 255).astype(np.uint8)))
        buf = io.BytesIO(); out.save(buf, "WEBP", lossless=True, method=6)
        sil[sil_hash] = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
        png.unlink(); nuevas += 1

    # consistencia: toda foto del mapa debe tener su WebP y su silueta
    faltan = [id_ for id_, m in mapa.items() if not (SRC / f"{m['foto']}.webp").exists() or m["silueta"] not in sil]
    if faltan:
        raise SystemExit(f"Faltan foto o silueta de: {faltan[:10]} ({len(faltan)})")
    SIL_JS.write_text("window.SILUETAS = " + json.dumps(sil, separators=(",", ":")) + ";\n", encoding="utf-8")

    # diputados.json: rutas finales (foto = archivo WebP relativo a dist/; silueta = clave en SILUETAS)
    dips = json.loads(Path("diputados.json").read_text(encoding="utf-8"))
    for d in dips:
        d["foto"] = f"fotos/{mapa[d['id']]['foto']}.webp"
        d["silueta"] = mapa[d["id"]]["silueta"]
    Path("diputados.json").write_text(json.dumps(dips, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{nuevas} fotos convertidas | {len(sil)} siluetas en {SIL_JS} ({SIL_JS.stat().st_size/1e3:.0f} KB)")
