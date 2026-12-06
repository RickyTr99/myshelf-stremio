// Collection folder covers drawn by MyShelf: a 16:9 backdrop from TMDB, darkened towards the bottom left, with the
// white logo of the studio/network on it, or the folder title in a bold font when there is no usable logo.
// Images are written once to <data>/covers/<hash>.jpg and served by /covers/<file>.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import opentype from 'opentype.js';
import sharp from 'sharp';
import { config } from '../config.ts';
import { cached } from '../cache.ts';
import { readBody } from '../http.ts';
import type { Brand } from '../catalogs/registry.ts';
import { IMG, tmdbGet } from '../sources/tmdb.ts';

/** Canvas per tile shape: same area, so logos sized by area look alike on both. */
interface Canvas { w: number; h: number }
const LANDSCAPE: Canvas = { w: 1280, h: 720 };
const SQUARE: Canvas = { w: 960, h: 960 };
const MARGIN = 68;
/** Bump when the drawing changes, so covers are drawn again. */
export const STYLE = 5;

const FONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts/ArchivoBlack-Regular.ttf');

export const coversDir = () => path.join(config.dataDir, 'covers');

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`image ${res.status}`);
  return readBody(res);
}

interface TmdbLogo { file_path: string; file_type?: string; vote_average?: number; aspect_ratio?: number }

/**
 * The first logo of a TMDB company or network (best voted first) that can be drawn white on a cover, or undefined.
 * The choice is kept for 30 days.
 */
export async function brandLogo(b: Brand): Promise<string | undefined> {
  const pick = await cached<{ path: string | null }>(`logo:${b.kind}:${b.id}`, { ttl: 30 * 86400, swr: 2 }, async () => {
    const r = await tmdbGet<{ logos?: TmdbLogo[] }>(`/${b.kind}/${b.id}/images`, {}, 30 * 86400);
    // `file_type` is the uploaded original (often .svg); TMDB serves every logo as the PNG named in `file_path`.
    const logos = (r.logos ?? []).filter((l) => l.file_path.endsWith('.png'));
    logos.sort((a, b2) => (b2.vote_average ?? 0) - (a.vote_average ?? 0));
    for (const l of logos.slice(0, 12)) {
      const buf = await download(`${IMG}/w500${l.file_path}`).catch(() => undefined);
      if (buf && (await whiteLogo(buf, LANDSCAPE).catch(() => undefined))) return { path: l.file_path };
    }
    return { path: null };
  }).catch(() => undefined);
  return pick?.path ?? undefined;
}

type Mark = { data: Buffer; width: number; height: number };

const isLight = (d: Buffer, i: number) => {
  const max = Math.max(d[i], d[i + 1], d[i + 2]);
  const min = Math.min(d[i], d[i + 1], d[i + 2]);
  return d[i + 3] >= 128 && min > 190 && max - min < 40;
};

/**
 * The logo as a white silhouette (keeps its alpha), sized by area so that wide and compact logos look equally
 * heavy (about 5% of the image, at most 38% wide and 22% high). Undefined when it has no transparency (a boxed
 * logo), is clearly taller than wide (unreadable at tile size) or gives an unreadable shape.
 * Two-tone logos (white letters on a coloured shape) are tried twice: first keeping only the light parts (a badge
 * becomes its letters), then as a cut-out (the shape stays, the white letters enclosed in it become holes, e.g. a
 * box with a name in it, Discovery+'s "D"). Single-colour logos become a plain silhouette.
 */
export async function whiteLogo(buf: Buffer, c: Canvas): Promise<Mark | undefined> {
  const trimmed = await sharp(buf).ensureAlpha().trim().png().toBuffer({ resolveWithObject: true });
  const aspect = trimmed.info.width / trimmed.info.height;
  if (aspect < 0.75) return undefined;
  const area = 0.05 * c.w * c.h;
  let w = Math.sqrt(area * aspect);
  let h = w / aspect;
  const k = Math.min(1, (0.38 * c.w) / w, (0.22 * c.h) / h);
  w = Math.round(w * k);
  h = Math.round(h * k);
  const { data, info } = await sharp(trimmed.data).resize(w, h, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true });
  let transparent = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 32) transparent++;
  if (transparent / (info.width * info.height) < 0.08) return undefined;
  let opaque = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    opaque++;
    if (isLight(data, i)) light++;
  }
  const twoTone = opaque > 0 && light / opaque > 0.08 && light / opaque < 0.7;
  return (twoTone && (await finish(knockout(data), info.width, info.height, aspect))) || finish(cutout(data, info.width, info.height), info.width, info.height, aspect);
}

/** Only the light parts, with a soft edge towards the coloured shape. */
function knockout(src: Buffer): Buffer {
  const d = Buffer.from(src);
  for (let i = 0; i < d.length; i += 4) {
    const min = Math.min(d[i], d[i + 1], d[i + 2]);
    d[i + 3] = Math.round(d[i + 3] * Math.max(0, Math.min(1, (min - 150) / 60)));
  }
  return d;
}

/** Everything opaque, except light areas that do not touch the outside (letters inside a shape): those are holes. */
function cutout(src: Buffer, w: number, h: number): Buffer {
  const d = Buffer.from(src);
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if (seen[start] || !isLight(d, start * 4)) continue;
    const comp = [start];
    seen[start] = 1;
    let outside = false;
    for (let n = 0; n < comp.length; n++) {
      const p = comp[n];
      const x = p % w;
      const y = (p - x) / w;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) { outside = true; continue; }
        const q = ny * w + nx;
        if (d[q * 4 + 3] < 128) outside = true;
        else if (!seen[q] && isLight(d, q * 4)) { seen[q] = 1; comp.push(q); }
      }
    }
    if (!outside) for (const p of comp) d[p * 4 + 3] = 0;
  }
  return d;
}

/** White, or undefined when unreadable: a solid blob (an emblem without inner detail) or too little ink. */
async function finish(d: Buffer, w: number, h: number, aspect: number): Promise<Mark | undefined> {
  let ink = 0;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = d[i + 1] = d[i + 2] = 255;
    if (d[i + 3] >= 128) ink++;
  }
  const fill = ink / (w * h);
  if (fill < 0.12 || (fill > 0.6 && aspect < 1.6)) return undefined;
  const png = await sharp(d, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
  return { data: png, width: w, height: h };
}

let font: opentype.Font | undefined;

/** Split into lines no wider than `max` at the given size. */
function wrap(f: opentype.Font, text: string, size: number, max: number): string[] {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const last = lines.at(-1);
    if (last !== undefined && f.getAdvanceWidth(`${last} ${word}`, size) <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}

/** The title in the bundled font, drawn as vector paths (no system fonts needed). */
async function titleText(title: string, c: Canvas): Promise<{ data: Buffer; width: number; height: number }> {
  font ??= opentype.parse(fs.readFileSync(FONT).buffer as ArrayBuffer);
  const text = title.toLocaleUpperCase('it');
  const max = c.w === c.h ? c.w * 0.75 : c.w * 0.5;
  // Capitals about 7.5% of the image high, as long as it fits in two lines; smaller otherwise.
  let size = 80;
  let lines = wrap(font, text, size, max);
  while (size > 44 && (lines.length > 2 || lines.some((l) => font!.getAdvanceWidth(l, size) > max))) {
    size -= 6;
    lines = wrap(font, text, size, max);
  }
  const lineH = Math.round(size * 1.05);
  // Upper-case text: the cap height is the visible top.
  const ascent = ((font.tables.os2?.sCapHeight ?? font.ascender * 0.7) / font.unitsPerEm) * size;
  const width = Math.ceil(Math.max(...lines.map((l) => font!.getAdvanceWidth(l, size)))) + 8;
  const height = lineH * (lines.length - 1) + Math.ceil(ascent) + 8;
  const paths = lines.map((l, i) => font!.getPath(l, 0, ascent + i * lineH, size).toPathData(2)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><path d="${paths}" fill="#fff"/></svg>`;
  return { data: await sharp(Buffer.from(svg)).png().toBuffer(), width, height };
}

const shade = (c: Canvas) => Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${c.w}" height="${c.h}">
    <defs>
      <linearGradient id="v" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0.35" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.85"/>
      </linearGradient>
      <linearGradient id="h" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#000" stop-opacity="0.55"/><stop offset="0.6" stop-color="#000" stop-opacity="0"/>
      </linearGradient>
    </defs>
    <rect width="100%" height="100%" fill="#000" fill-opacity="0.12"/>
    <rect width="100%" height="100%" fill="url(#v)"/>
    <rect width="100%" height="100%" fill="url(#h)"/>
  </svg>`,
);

export interface BillboardInput {
  /** TMDB backdrop URL (any size). */
  backdrop: string;
  title: string;
  /** TMDB logo path (e.g. "/abc.png"), drawn white instead of the title. */
  logoPath?: string;
  /** Square tile instead of 16:9. */
  square?: boolean;
}

/** Delete covers older than `days` (TMDB's 6-month cache limit): they are drawn again when asked. */
export function pruneCovers(days: number): number {
  const dir = coversDir();
  if (!fs.existsSync(dir)) return 0;
  const limit = Date.now() - days * 86400_000;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const file = path.join(dir, f);
    if (fs.statSync(file).mtimeMs < limit) {
      fs.rmSync(file, { force: true });
      n++;
    }
  }
  return n;
}

/** Draw (or reuse) the cover and return its file name. */
export async function billboard(input: BillboardInput): Promise<string> {
  const hash = crypto.createHash('sha1').update(JSON.stringify([STYLE, input.backdrop, input.title, input.logoPath ?? '', ...(input.square ? ['square'] : [])])).digest('hex').slice(0, 20);
  const name = `${hash}.jpg`;
  const file = path.join(coversDir(), name);
  if (fs.existsSync(file)) return name;

  const c = input.square ? SQUARE : LANDSCAPE;
  const backdrop = await download(input.backdrop.replace(/\/w\d+\//, '/w1280/'));
  let mark = input.logoPath
    ? await download(`${IMG}/w500${input.logoPath}`).then((b) => whiteLogo(b, c)).catch(() => undefined)
    : undefined;
  mark ??= await titleText(input.title, c);

  const jpg = await sharp(backdrop)
    .resize(c.w, c.h, { fit: 'cover', position: 'attention' })
    .composite([
      { input: shade(c), top: 0, left: 0 },
      { input: mark.data, left: MARGIN, top: Math.max(MARGIN, c.h - MARGIN - mark.height) },
    ])
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  fs.mkdirSync(coversDir(), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, jpg);
  fs.renameSync(`${file}.tmp`, file);
  return name;
}
