/** Run node mobile/tools/ios-artwork.cjs at the repo root to refresh the Xcode assets. */
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const sharp = require('sharp');
const { R_W, WORD, WORD_W, paint, setText } = require('../../public/brand/generate.js');

const catalog = join(__dirname, '../ios/App/App/Assets.xcassets');
const gold = ['#c69a62', '#fff4cf', '#f2d3a0', '#fff8e7', '#d9aa70', '#ffeaca'];
const silver = ['#a0afbc', '#ffffff', '#c5d3de', '#f5faff', '#96a7bc', '#edf5ff'];
const ink = {
  ground: ['#345f68', '#183d46', '#0a232c', '#081923', '#102f39'],
  fold: ['#285663', '#102e37', '#0b1c29', '#264b56', '#12323d'],
  line: '#97c5c5', foil: gold, edge: '#936435',
};
const graphite = {
  ground: ['#424b58', '#222732', '#12151c', '#090b10', '#202631'],
  fold: ['#394250', '#171c26', '#090c14', '#363f4e', '#161c26'],
  line: '#b2bdcf', foil: silver, edge: '#606d84',
};

function gradient(id, coords, colors) {
  const [x1, y1, x2, y2] = coords;
  const stops = colors.map((color, i) =>
    `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`);
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops.join('')}</linearGradient>`;
}

function svg(width, height, viewBox, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${viewBox}">\n${body}\n</svg>\n`;
}

// The phone and tablet stretch the field independently from the lettering.
function field(palette, launch = false) {
  const { ground, fold, foil, line } = palette;
  const defs = [
    gradient('base', [0, 0, 780, 1110], ground),
    gradient('fold', [15, 0, 400, 440], fold),
    gradient('thread', [0, 500, 610, 0], foil),
  ];
  const paths = [];
  const count = launch ? 44 : 19;
  const depth = launch ? 0.61 : 0.83;
  // Sweep a set of fine, tapered engravings between two different curves.
  function curve(t) {
    const y = n => Math.round(n * depth);
    const x = n => Math.round(n * (launch ? 1.24 : 0.86));
    return `M-20 ${y(660 - 510 * t)}C${x(244 - 180 * t)} ${y(418 - 212 * t)} ${x(14 + 420 * t)} ${y(86 - 80 * t)} ${x(766 - 276 * t)} -12`;
  }
  paths.push(`<path d="${curve(0)}H-20Z" fill="url(#fold)"/>`);
  for (let i = 1; i < count; i++) {
    paths.push(`<path d="${curve(i / count)}" stroke="${line}" stroke-opacity="0.42" stroke-width="${launch ? 1 : 3}"/>`);
  }
  paths.push(`<path d="${curve(0)}" transform="translate(${launch ? 7 : 13} ${launch ? 5 : 13})" stroke="url(#thread)" stroke-width="${launch ? 1 : 3}" opacity=".55"/>`);
  paths.push(`<path d="${curve(0)}" stroke="url(#thread)" stroke-width="${launch ? 2 : 9}"/>`);
  const corner = `<g fill="none">\n${paths.join('\n')}\n</g>`;
  return `<defs>${defs.join('\n')}</defs>
<rect width="1024" height="1024" fill="url(#base)"/>
${corner}
<g transform="rotate(180 512 512)">${corner}</g>`;
}

function glyph(letter, k, center, top, color) {
  const width = letter === 'R' ? R_W : WORD_W;
  return paint(setText(letter, { k, ox: center - width * k / 2, oy: top }), { fg: color, accent: color });
}

// A seeded, horizontally stretched grain gives each finish the same fine brushing.
async function brushedFace(relief) {
  const { data, info } = await sharp(Buffer.from(relief)).resize(1024).raw().toBuffer({ resolveWithObject: true });
  let seed = 1024;
  let grain = 0;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    grain = 0.91 * grain + (seed / 2 ** 32 - 0.5) * 5;
    if (!data[i + 3]) continue;
    for (let c = i; c < i + 3; c++) {
      data[c] = Math.max(0, Math.min(255, Math.round(data[c] + grain)));
    }
  }
  return sharp(data, { raw: info }).png().toBuffer();
}

async function icon(filename, palette, tinted = false) {
  const foil = gradient('foil', [310, 160, 690, 882], palette.foil);
  const mark = (dy, color) => glyph('R', 6.2, 512, 202 + dy, color);
  const shadow = svg(1024, 1024, '1024 1024', mark(19, '#000000'));
  const shade = await sharp(Buffer.from(shadow)).blur(18).png().toBuffer();
  const relief = svg(2048, 2048, '1024 1024', [
    `<defs>${foil}</defs>`,
    mark(8, palette.edge), mark(4, palette.edge), mark(-3, '#fffdf2'), mark(0, 'url(#foil)'),
  ].join('\n'));
  const face = await brushedFace(relief);
  const surface = svg(2048, 2048, '1024 1024', field(palette));
  const rgb = await sharp(Buffer.from(surface)).resize(1024)
    .composite([{ input: shade }, { input: face }]).png().toBuffer();
  const output = sharp(rgb).removeAlpha();
  if (tinted) output.toColourspace('b-w');
  await output.png({ compressionLevel: 9 }).toFile(join(catalog, 'AppIcon.appiconset', filename));
}

function launch() {
  const art = [
    `<defs>${gradient('foil', [300, 0, 477, 315], gold)}</defs>`,
    glyph('R', 3, 384, 10, 'url(#foil)'),
    glyph(WORD, 1, 384, 394, '#fffaf1'),
    '<path d="M190 574L350 572V576ZM578 574L418 572V576ZM384 560L398 574L384 588L370 574Z" fill="#e5c292"/>',
  ].join('\n');
  const lockup = svg(192, 150, '768 600', art);
  writeFileSync(join(catalog, 'Splash.imageset', 'RebelShops.svg'), lockup);
  const background = svg(512, 512, '1024 1024', field(ink, true));
  writeFileSync(join(catalog, 'LaunchField.imageset', 'LaunchField.svg'), background);

  // Shared by the bundled screens and the web sign-in sheet (deployed without mobile/).
  const brand = join(__dirname, '../../public/brand');
  writeFileSync(join(brand, 'app-lockup.svg'), lockup);
  writeFileSync(join(brand, 'app-field.svg'), background.replace('<svg ', '<svg preserveAspectRatio="none" '));
}

launch();
Promise.all([
  icon('Light.png', ink),
  icon('Dark.png', graphite),
  icon('Tinted.png', graphite, true),
]).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
