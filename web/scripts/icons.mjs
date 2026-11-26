// Renders the PWA icons in public/icons/ from public/icons/logo-source.svg. Run it after changing the logo:
//   npm install --no-save sharp && node scripts/icons.mjs
// The PNGs are committed, so the build does not need sharp.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const DIR = fileURLToPath(new URL('../public/icons/', import.meta.url));
const source = fs.readFileSync(path.join(DIR, 'logo-source.svg'), 'utf8');

// "any" icons: the rounded square is part of the drawing.
const ANY = [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
];

// Maskable icons: the system crops them (circle, squircle), so the background fills the square and the mark stays
// inside the central safe zone (80%).
const maskable = source
  .replace(/<rect width="64" height="64" rx="16"/, '<rect width="64" height="64"')
  .replace('<svg x="9" y="9" width="46" height="46"', '<svg x="15" y="15" width="34" height="34"');
const MASKABLE = [
  ['icon-maskable-192.png', 192],
  ['icon-maskable-512.png', 512],
];

async function render(svg, file, size) {
  await sharp(Buffer.from(svg), { density: 600 }).resize(size, size).png().toFile(path.join(DIR, file));
  console.log(`${file} ${size}x${size}`);
}

for (const [file, size] of ANY) await render(source, file, size);
for (const [file, size] of MASKABLE) await render(maskable, file, size);
