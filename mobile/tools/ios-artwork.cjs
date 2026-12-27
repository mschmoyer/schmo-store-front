/** Run from the repo root with node mobile/tools/ios-artwork.cjs after a brand change. */
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const sharp = require('sharp');
const { C, M, R_W, WORD, WORD_W, paint, setText, tileSvg } = require('../../public/brand/generate.js');

const catalog = join(__dirname, '../ios/App/App/Assets.xcassets');

async function icon(name, ground, fg) {
  // iOS masks the square. Keep the R at the brand tile's small-size weight.
  const source = tileSvg('ios', { radius: 0, ground, fg });
  await sharp(Buffer.from(source), { density: 1440 })
    .resize(1024, 1024)
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(join(catalog, 'AppIcon.appiconset', name));
}

function launch() {
  // Center the two lines separately and include the p below the baseline.
  const white = { fg: C.white, accent: C.white };
  const width = 768;
  const height = 480;
  const k = 2.5;
  const nameY = k * M.cap + 80;
  const top = (height - nameY - M.desc) / 2;
  const mark = setText('R', { k, ox: (width - k * R_W) / 2, oy: top });
  const name = setText(WORD, { ox: (width - WORD_W) / 2, oy: top + nameY });
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="120" viewBox="0 0 ${width} ${height}">`,
    paint(mark, white),
    paint(name, white),
    '</svg>',
    '',
  ].join('\n');
  writeFileSync(join(catalog, 'Splash.imageset', 'RebelShops.svg'), svg);
}

launch();
Promise.all([
  icon('Light.png', C.white, C.ink),
  icon('Dark.png', C.ink, C.white),
  icon('Tinted.png', '#000000', C.white),
]).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
