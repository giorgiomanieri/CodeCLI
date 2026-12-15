import fs from 'node:fs/promises';

import sharp from 'sharp';

/**
 * Draws every icon of the app (web, phone, Windows, macOS, Linux) from public/logo.svg.
 * Run it with `npm run icons` after changing the logo.
 */
const logo = await fs.readFile('public/logo.svg', 'utf8');
// Phones cut the icon to their own shape: the background has to reach the corners.
const squareLogo = logo.replace(/ rx="\d+"/, '');

const draw = (svg, size) => sharp(Buffer.from(svg), { density: 72 * Math.max(1, size / 64) }).resize(size, size).png().toBuffer();

async function writePngs(svg, sizes, pathOf) {
  for (const size of sizes) await fs.writeFile(pathOf(size), await draw(svg, size));
}

/** PNG images in an .ico: a directory of 16-byte entries, then the images. */
async function buildIco(sizes) {
  const images = await Promise.all(sizes.map((size) => draw(logo, size)));
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((image, index) => {
    const entry = 6 + 16 * index;
    header[entry] = sizes[index] % 256;
    header[entry + 1] = sizes[index] % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(image.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += image.length;
  });
  return Buffer.concat([header, ...images]);
}

/** macOS draws icons with a margin around them: 824 of 1024 pixels. */
async function drawMac(size) {
  const inner = Math.round((size * 824) / 1024);
  return sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await draw(logo, inner) }])
    .png()
    .toBuffer();
}

async function buildIcns(entries) {
  const chunks = await Promise.all(entries.map(async ([type, size]) => {
    const image = await drawMac(size);
    const head = Buffer.alloc(8);
    head.write(type, 0, 'ascii');
    head.writeUInt32BE(image.length + 8, 4);
    return Buffer.concat([head, image]);
  }));
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

await fs.writeFile('public/favicon.svg', logo);
await writePngs(logo, [32, 64, 128, 256, 512], (size) => `public/logo-${size}.png`);
await fs.writeFile('public/favicon.png', await draw(logo, 32));
await writePngs(squareLogo, [72, 96, 128, 144, 152, 192, 384, 512], (size) => `public/icons/icon-${size}x${size}.png`);
await writePngs(logo, [16, 32, 48, 64, 128, 256, 512], (size) => `electron/assets/icons/${size}x${size}.png`);
await fs.writeFile('electron/assets/logo-windows.ico', await buildIco([16, 24, 32, 48, 64, 128, 256]));
await fs.writeFile('electron/assets/logo-macos.png', await drawMac(1024));
await fs.writeFile('electron/assets/logo-macos.icns', await buildIcns([
  ['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512],
  ['ic10', 1024], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
]));
console.log('Icons drawn from public/logo.svg');
