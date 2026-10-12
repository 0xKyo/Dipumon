"""Crea dist/prueba.html: copia de index.html con el calendario adelantado N días (para probar "Días anteriores").
Uso: python votos/crear_prueba.py [días=40]"""
import re
import sys
from datetime import date, timedelta
from pathlib import Path

dias = int(sys.argv[1]) if len(sys.argv) > 1 else 40
base = Path("dist/final.html")  # si existe, es la versión real (index.html puede ser la de prueba)
if not base.exists():
    base = Path("dist/index.html")
src = base.read_text(encoding="utf-8")
m = re.search(r"const EPOCH = '(\d{4}-\d{2}-\d{2})';", src)
epoch = date.fromisoformat(m.group(1)) - timedelta(days=dias)
out = src.replace(m.group(0), f"const EPOCH = '{epoch.isoformat()}'; // PRUEBA: calendario adelantado {dias} días", 1)
out = out.replace("<title>Dipumon</title>", "<title>Dipumon (PRUEBA)</title>", 1)
Path("dist/prueba.html").write_text(out, encoding="utf-8")
print(f"dist/prueba.html: día #1 = {epoch}, hoy = día #{dias + 1}")
