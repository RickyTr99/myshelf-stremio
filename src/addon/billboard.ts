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
import { readBody } from '../http.ts';
import type { Brand } from '../catalogs/registry.ts';
import { IMG, tmdbGet } from '../sources/tmdb.ts';

/** Canvas per tile shape: same area, so logos sized by area look alike on both. */
interface Canvas { w: number; h: number }
const LANDSCAPE: Canvas = { w: 1280, h: 720 };
const SQUARE: Canvas = { w: 960, h: 960 };
const MARGIN = 68;
/** Bump when the drawing changes, so covers are drawn again. */
export const STYLE = 4;

const FONT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/fonts/ArchivoBlack-Regular.ttf');

export const coversDir = () => path.join(config.dataDir, 'covers');

async function download(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`image ${res.status}`);
  return readBody(res);
}

interface TmdbLogo { file_path: string; file_type?: string; vote_average?: number; aspect_ratio?: number }

/** Best PNG logo of a TMDB company or network, or undefined. */
export async function brandLogo(b: Brand): Promise<string | undefined> {
  const r = await tmdbGet<{ logos?: TmdbLogo[] }>(`/${b.kind}/${b.id}/images`, {}, 30 * 86400).catch(() => undefined);
  // `file_type` is the uploaded original (often .svg); TMDB serves every logo as the PNG named in `file_path`.
  const logos = (r?.logos ?? []).filter((l) => l.file_path.endsWith('.png'));
  logos.sort((a, b2) => (b2.vote_average ?? 0) - (a.vote_average ?? 0));
  return logos[0]?.file_path;
}

/**
 * The logo as a white silhouette (keeps its alpha), sized by area so that wide and compact logos look equally
 * heavy (about 5% of the image, at most 38% wide and 22% high). Undefined when it has no transparency (a boxed
 * logo) or is clearly taller than wide (unreadable at tile size): the title is drawn instead.
 */
async function whiteLogo(buf: Buffer, c: Canvas): Promise<{ data: Buffer; width: number; height: number } | undefined> {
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
  // Two-tone logos (white letters on a coloured shape, e.g. a badge) would become a blank shape: keep only the
  // light parts. Single-colour logos become a plain white silhouette.
  let opaque = 0;
  let light = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    opaque++;
    const max = Math.max(data[i], data[i + 1], data[i + 2]);
    const min = Math.min(data[i], data[i + 1], data[i + 2]);
    if (min > 190 && max - min < 40) light++;
  }
  const knockout = opaque > 0 && light / opaque > 0.08 && light / opaque < 0.7;
  for (let i = 0; i < data.length; i += 4) {
    if (knockout) {
      const min = Math.min(data[i], data[i + 1], data[i + 2]);
      // Soft edge between the coloured shape and the light letters.
      data[i + 3] = Math.round((data[i + 3] * Math.max(0, Math.min(1, (min - 150) / 60))));
    }
    data[i] = data[i + 1] = data[i + 2] = 255;
  }
  // Unreadable results: a solid blob (an emblem without inner detail) or too little ink (thin, tiny text).
  let ink = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) ink++;
  const fill = ink / (info.width * info.height);
  if (fill < 0.12 || (fill > 0.6 && aspect < 1.6)) return undefined;
  const png = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  return { data: png, width: info.width, height: info.height };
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
