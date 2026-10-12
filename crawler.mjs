// Crawler de diputados HCDN. Uso: node crawler.mjs
// Baja las fotos originales a dist/fotos/<hash>.png y genera diputados.json e imagenes.json.
// Después: `python siluetas.py` (convierte a WebP + siluetas) y `node build.mjs` (dias.js, diputados.js, votaciones.js).
import { mkdir, writeFile, readFile, access } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';

const BASE = 'https://www.hcdn.gob.ar';
const decode = (s) =>
  s.replace(/&nbsp;?/g, ' ').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const text = (s) => decode(s.replace(/<[^>]+>/g, ' '));

async function get(url, binary = false, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Dipumon juego educativo)' } });
      if (!r.ok) throw new Error(r.status);
      return binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
    } catch (e) {
      if (i === tries - 1) throw new Error(`${url}: ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * (i + 1) ** 2));
    }
  }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

const exists = (p) => access(p).then(() => true, () => false);

// Los archivos de imagen se llaman con un hash aleatorio (imagenes.json: id -> {foto, silueta}) para que
// la URL no revele quién es. Se conserva el hash de cada diputado entre corridas.
const imagenes = await readFile('imagenes.json', 'utf8').then(JSON.parse, () => ({}));
const hashes = new Set(Object.values(imagenes).flatMap((m) => [m.foto, m.silueta]));
const nuevoHash = () => { let h; do h = randomBytes(8).toString('hex'); while (hashes.has(h)); hashes.add(h); return h; };
const hashesDe = (id) => (imagenes[id] ??= { foto: nuevoHash(), silueta: nuevoHash() });
const field = (html, cls) => {
  const m = html.match(new RegExp(`class="${cls}"[^>]*>[\\s\\S]*?</strong>\\s*<span>([\\s\\S]*?)</span>`));
  return m ? text(m[1]) : '';
};

await mkdir('dist/fotos', { recursive: true });
const index = await get(`${BASE}/diputados/index.html`);
const rows = [...index.matchAll(/<tr>\s*<td><img src="([^"]+)"[\s\S]*?<\/tr>/g)].map((m) => m[0]);
const list = rows.map((r) => {
  const tds = [...r.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => m[1]);
  const link = tds[1].match(/href="([^"]+)"/)?.[1];
  return {
    slug: link?.split('/').filter(Boolean).pop(),
    link,
    foto: tds[0].match(/src="([^"]+)"/)[1],
    nombreCompleto: text(tds[1]), // "Apellido, Nombre"
    distrito: text(tds[2]),
    bloque: text(tds[3]),
    mandato: text(tds[4]),
    inicioMandato: text(tds[5]),
    finMandato: text(tds[6]),
    fechaNacimiento: text(tds[7]),
  };
}).filter((d) => d.slug);
console.log(`${list.length} diputados en el índice`);

const out = [];
await pool(list, 2, async (d, k) => {
  try {
    await new Promise((r) => setTimeout(r, 300));
    const html = await get(BASE + d.link);
    const [apellido, nombre] = d.nombreCompleto.split(',').map((s) => s.trim());
    const sexo = /Diputada de la Naci/.test(html) ? 'F' : 'M';
    const email = html.match(/href="mailto:([^"]+)"/)?.[1]?.toLowerCase() ?? '';
    const medium = html.match(/class="img-fluid"\s+src="([^"]+)"/)?.[1] ?? d.foto.replace('_small', '_medium');
    const h = hashesDe(d.slug);
    const file = `dist/fotos/${h.foto}.png`;
    const yaEsta = (await exists(file)) || (await exists(file.replace(/\.png$/, '.webp'))); // siluetas.py convierte los PNG a WebP
    if (!yaEsta) await writeFile(file, await get(medium, true));
    out.push({
      id: d.slug,
      nombre: `${nombre} ${apellido}`, // nombre en orden natural, lo que se elige en el juego
      apellido, nombrePila: nombre, nombreCompleto: d.nombreCompleto, sexo,
      foto: `fotos/${h.foto}.webp`, // ruta relativa a dist/ (donde vive la web)
      silueta: h.silueta, // clave dentro de window.SILUETAS (dist/siluetas.js)
      distrito: field(html, 'encabezadoDistrito') || d.distrito,
      bloque: d.bloque,
      profesion: field(html, 'encabezadoProfesion'),
      fechaNacimiento: field(html, 'encabezadoFecha') || d.fechaNacimiento,
      mandato: d.mandato, inicioMandato: d.inicioMandato, finMandato: d.finMandato,
      email, url: BASE + d.link,
    });
  } catch (e) { console.warn('FALLÓ', d.slug, e.message); }
  if (k % 25 === 0) console.log(`${k}/${list.length}`);
});

out.sort((a, b) => a.nombreCompleto.localeCompare(b.nombreCompleto, 'es'));
await writeFile('imagenes.json', JSON.stringify(imagenes, null, 1));
await writeFile('diputados.json', JSON.stringify(out, null, 1));
console.log(`Listo: ${out.length} diputados`);
