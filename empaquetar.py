"""Empaqueta dist/ en dipumon.zip para subir a itch.io (index.html queda en la raíz del zip, rutas con "/").
Uso: python empaquetar.py"""
import zipfile
from pathlib import Path

DIST, ZIP = Path("dist"), Path("dipumon.zip")
EXCLUIR = {"final.html", "prueba.html"}  # copias para alternar a mano (index.html es la versión que se sube)
archivos = sorted(p for p in DIST.rglob("*") if p.is_file() and p.name not in EXCLUIR)
if not (DIST / "index.html").exists():
    raise SystemExit("Falta dist/index.html")
ZIP.unlink(missing_ok=True)
with zipfile.ZipFile(ZIP, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in archivos:
        z.write(p, p.relative_to(DIST).as_posix())
print(f"{ZIP}: {len(archivos)} archivos, {ZIP.stat().st_size / 1e6:.2f} MB")
