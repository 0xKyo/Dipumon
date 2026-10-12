// Procesa las actas de api.argentinadatos.com (/v1/diputados/actas) y arma ../votaciones.json
//   node procesar.mjs        (descarga el JSON si no está en ../votos_raw/actas_all.json)
import { readFile, writeFile, access } from 'node:fs/promises';

const RAW = '../votos_raw/actas_all.json';
const URL = 'https://api.argentinadatos.com/v1/diputados/actas';
const DESDE = '2023-12-01'; // inclusive, hora Argentina
const IGNORAR = ['mocion de emplazamiento', 'apartamiento de reglamento'];
const IGNORAR_CONTIENE = ['declaracion como']; // en cualquier parte del título
// "CAPITULO" + número romano válido (I, II, IV, XII…); estricto para no confundir palabras como "CIVIL"
const ROMANO = '(?=[ivxlcdm])m{0,3}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})';
const IGNORAR_REGEX = [
  new RegExp(`\\bcapitulo\\s+${ROMANO}\\b`),
  /\bart\.?\s*\d/, // "ART. 4" (no incluye "ARTS. 2 AL 6" ni "ARTÍCULO 7")
];
const CODIGO = { afirmativo: 'a', negativo: 'n', abstencion: 'b', ausente: 'x', presidente: 'p' };
// Regla: no mostrar lo aprobado con más de 2/3 de los votos emitidos, salvo que la mayoría de
// los votantes de este bloque (en esa fecha) haya votado en contra.
const BLOQUE_EXCEPCION = 'La Libertad Avanza';
const RAW_DIPS = '../votos_raw/dips_api.json';
const URL_DIPS = 'https://api.argentinadatos.com/v1/diputados/diputados';

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const fechaAR = (iso) => new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString().slice(0, 10);

async function bajar(url, destino) {
  if (await access(destino).then(() => true, () => false)) return;
  const r = await fetch(url, { headers: { 'User-Agent': 'Dipumon juego educativo' } });
  if (!r.ok) throw new Error(`HTTP ${r.status} en ${url}`);
  await writeFile(destino, Buffer.from(await r.arrayBuffer()));
}
await bajar(URL, RAW);
await bajar(URL_DIPS, RAW_DIPS);
const todas = JSON.parse(await readFile(RAW, 'utf8'));

// Bloque de cada votante en la fecha de la votación. La API solo guarda el bloque más reciente
// de cada diputado (con su fecha de inicio): quien no tiene registro vigente en esa fecha se
// considera de otro bloque.
const nombreClave = (s) => norm(s).replace(/["'“”][^"'“”]*["'“”]/g, '').replace(/[^a-z, ]/g, '').replace(/\s+/g, ' ').trim();
const clavesDip = (ap, no) => { const a = nombreClave(ap), n = nombreClave(no).split(' ').filter(Boolean); return [`${a}|${n.join(' ')}`, `${a}|${n[0]}`]; };
const idxBloques = new Map();
for (const d of JSON.parse(await readFile(RAW_DIPS, 'utf8')))
  for (const k of clavesDip(d.apellido, d.nombre)) idxBloques.set(k, [...(idxBloques.get(k) ?? []), d]);
const bloqueEn = (nombreActa, fecha) => {
  const [ap, no] = nombreActa.split(',').map((s) => s.trim());
  const vig = clavesDip(ap, no ?? '').flatMap((k) => idxBloques.get(k) ?? [])
    .filter((d) => d.periodoBloque.inicio.slice(0, 10) <= fecha && fecha <= d.periodoBloque.fin.slice(0, 10));
  return vig[0]?.bloque ?? null;
};
// ¿Aprobada con más de 2/3 y sin que la mayoría del bloque de excepción haya votado en contra?
function dosTerciosSinExcepcion(a, fecha) {
  const emitidos = a.votosAfirmativos + a.votosNegativos + a.abstenciones;
  if (a.resultado !== 'afirmativo' || a.votosAfirmativos / emitidos <= 2 / 3) return false;
  const c = { afirmativo: 0, negativo: 0, abstencion: 0 };
  for (const v of a.votos) if (v.tipoVoto in c && bloqueEn(v.diputado, fecha) === BLOQUE_EXCEPCION) c[v.tipoVoto]++;
  const votaron = c.afirmativo + c.negativo + c.abstencion;
  return !(votaron > 0 && c.negativo > votaron / 2);
}
const diputados = JSON.parse(await readFile('../diputados.json', 'utf8'));
const porNombre = new Map(diputados.map((d) => [norm(d.nombreCompleto), d.id]));

// La API repite actas (mismo id, contenido idéntico): me quedo con una sola copia.
const unicas = [...new Map(todas.map((a) => [a.id, a])).values()];
const descartes = { antes: 0, ignorada: 0, dosTercios: 0, repetidas: todas.length - unicas.length };
const actas = [];
for (const a of unicas) {
  const fecha = fechaAR(a.fecha);
  if (fecha < DESDE) { descartes.antes++; continue; }
  if (IGNORAR.some((p) => norm(a.titulo).startsWith(p)) || IGNORAR_CONTIENE.some((p) => norm(a.titulo).includes(p))
      || IGNORAR_REGEX.some((re) => re.test(norm(a.titulo)))) { descartes.ignorada++; continue; }
  if (dosTerciosSinExcepcion(a, fecha)) { descartes.dosTercios++; continue; }
  actas.push(a);
}
actas.sort((x, y) => x.fecha.localeCompare(y.fecha));

const sinMatch = new Map(); // nombre -> cantidad de actas
const filas = new Map(diputados.map((d) => [d.id, Array(actas.length).fill('?')])); // ? = no estaba en el cargo
const meta = actas.map((a, i) => {
  const vistos = new Set();
  for (const v of a.votos) {
    const id = porNombre.get(norm(v.diputado));
    const cod = CODIGO[v.tipoVoto];
    if (!cod) throw new Error(`tipoVoto desconocido: ${v.tipoVoto}`);
    if (!id) { sinMatch.set(v.diputado, (sinMatch.get(v.diputado) ?? 0) + 1); continue; }
    if (vistos.has(id)) throw new Error(`diputado repetido en acta ${a.id}: ${v.diputado}`);
    vistos.add(id);
    filas.get(id)[i] = cod;
  }
  return {
    id: a.id, fecha: fechaAR(a.fecha), hora: new Date(new Date(a.fecha).getTime() - 3 * 3600e3).toISOString().slice(11, 16),
    titulo: a.titulo, resultado: a.resultado, sesion: a.sesion, periodo: +a.periodo, reunion: +a.reunion,
    afirmativos: a.votosAfirmativos, negativos: a.votosNegativos, abstenciones: a.abstenciones, ausentes: a.ausentes,
    mayoria: a.mayoria, presidente: a.presidente,
  };
});

const votos = Object.fromEntries([...filas].map(([id, f]) => [id, f.join('')]));
const salida = JSON.stringify({
  leyenda: { a: 'afirmativo', n: 'negativo', b: 'abstención', x: 'ausente', p: 'presidente (no vota)', '?': 'no era diputado en esa fecha' },
  fuente: URL, actas: meta, votos,
});
await writeFile('../votaciones.json', salida);
// (dist/votaciones.js lo genera build.mjs, recortado a las votaciones relevantes)
console.log(`actas: ${actas.length} (descartadas: ${descartes.antes} anteriores a ${DESDE}, ${descartes.ignorada} de moción/apartamiento/etc., ${descartes.dosTercios} aprobadas con más de 2/3,${descartes.repetidas} repetidas en el API)`);
console.log(`rango: ${meta[0].fecha} .. ${meta.at(-1).fecha}`);
const conVotos = Object.values(votos).filter((s) => /[anbxp]/.test(s)).length;
console.log(`diputados del juego con votos: ${conVotos}/${diputados.length}`);
console.log(`nombres del API sin match en el juego: ${sinMatch.size}`);
console.log([...sinMatch].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([n, c]) => `  ${n} (${c})`).join('\n'));
const sinVoto = diputados.filter((d) => !/[anbxp]/.test(votos[d.id])).map((d) => d.nombreCompleto);
console.log(`del juego sin ningún voto (${sinVoto.length}):`, sinVoto.join('; '));
