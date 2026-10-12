// Genera los datos de la web dentro de dist/ (que es donde vive el sitio: index.html, fotos/, siluetas/).
//   dist/diputados.js  <- solo id y nombre (lo que necesita el buscador; no revela fotos ni datos)
//   dist/dias.js       <- un registro CIFRADO por día, ya en el orden del juego (el mismo para todos los jugadores)
//   dist/votaciones.js <- votaciones.json recortado a las de relevantes.json, con su nombre amigable como título
// Uso: node build.mjs     (diputados.json lo genera crawler.mjs)
import { readFile, writeFile, readdir } from 'node:fs/promises';

// ---- Orden de los días: mezcla determinista (la misma que usaba el juego, así no cambian los días ya jugados) ----
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const SEMILLA = 20261012;
// ---- Cifrado simple (XOR con flujo sembrado por el número de día). Misma clave y método que index.html ----
const SAL = 'dipumon-sal-v1|';
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0; };
function cifrar(obj, k) {
  const flujo = mulberry32(fnv(SAL + k));
  return Buffer.from(Buffer.from(JSON.stringify(obj), 'utf8').map((b) => b ^ Math.floor(flujo() * 256))).toString('base64');
}

const dips = JSON.parse(await readFile('diputados.json', 'utf8'));
const orden = [...dips].sort((a, b) => (a.id < b.id ? -1 : 1));
const rnd = mulberry32(SEMILLA);
for (let i = orden.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [orden[i], orden[j]] = [orden[j], orden[i]]; }
// Este diputado va primero (día #1); el resto conserva su orden relativo.
const PRIMERO = 'epaulon';
const iPrimero = orden.findIndex((d) => d.id === PRIMERO);
if (iPrimero < 0) throw new Error(`PRIMERO no existe: ${PRIMERO}`);
orden.unshift(...orden.splice(iPrimero, 1));
const dias = orden.map((d, i) => cifrar({
  id: d.id, nombre: d.nombre, foto: d.foto, silueta: d.silueta, profesion: d.profesion, fechaNacimiento: d.fechaNacimiento,
  inicioMandato: d.inicioMandato, mandato: d.mandato, distrito: d.distrito, bloque: d.bloque, url: d.url,
}, i + 1));
await writeFile('dist/dias.js', `window.DIAS = ${JSON.stringify(dias)};
`);
await writeFile('dist/diputados.js', `window.DIPUTADOS = ${JSON.stringify(dips.map(({ id, nombre }) => ({ id, nombre })))};
`);
console.log(`dias.js: ${dias.length} días cifrados | diputados.js: ${dips.length} (solo id y nombre)`);

const relevantesJson = JSON.parse(await readFile('relevantes.json', 'utf8'));
const relevantes = new Set(relevantesJson.map((r) => r.id));
const nombres = new Map(relevantesJson.map((r) => [r.id, r.nombre ?? r.titulo]));

// votaciones.js recortado: solo las votaciones relevantes y solo los campos que usa el juego
const V = JSON.parse(await readFile('votaciones.json', 'utf8'));
const idx = V.actas.map((a, i) => (relevantes.has(a.id) ? i : -1)).filter((i) => i >= 0);
const faltan = [...relevantes].filter((id) => !V.actas.some((a) => a.id === id));
if (faltan.length) throw new Error(`Relevantes que no están en votaciones.json: ${faltan}`);
const recortado = {
  actas: idx.map((i) => { const { id, fecha, resultado } = V.actas[i]; return { id, fecha, titulo: nombres.get(id), resultado }; }),
  votos: Object.fromEntries(Object.entries(V.votos).map(([dip, s]) => [dip, idx.map((i) => s[i]).join('')])),
};
await writeFile('dist/votaciones.js', `window.VOTACIONES = ${JSON.stringify(recortado)};\n`);

console.log(`votaciones.js: ${V.actas.length} -> ${recortado.actas.length} votaciones`);
console.log('dist/:', (await readdir('dist')).join(', '));
