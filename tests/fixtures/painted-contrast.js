/**
 * Lowest contrast between a text element's ink and the pixels painted behind it.
 *
 * Read from a screenshot with the lettering hidden, because the scrim, the
 * gradient and the photograph only meet once the browser composites them.
 *
 * @param {import('@playwright/test').Page} page - The page it is on.
 * @param {import('@playwright/test').Locator} target - One element holding text.
 * @returns {Promise<number>} The worst ratio found, 1 to 21.
 */
async function paintedContrast(page, target) {
  const { ink, clip } = await target.evaluate((node) => {
    // The lettering's own box: a button's border is drawn in the same ink.
    const range = document.createRange();
    range.selectNodeContents(node);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { ink: getComputedStyle(node).color, clip: { x, y: y + window.scrollY, width, height } };
  });
  await target.evaluate((node) => node.style.setProperty('-webkit-text-fill-color', 'transparent'));
  const shot = (await page.screenshot({ clip, fullPage: true })).toString('base64');
  await target.evaluate((node) => node.style.removeProperty('-webkit-text-fill-color'));

  return page.evaluate(
    async ([png, color]) => {
      const luminance = (r, g, b) => {
        const channel = (value) => {
          const c = value / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
      };
      // Not `fetch('data:…')`: the storefront's own CSP refuses it.
      const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const text = luminance(...color.match(/[\d.]+/g).slice(0, 3).map(Number));
      let worst = 21;
      for (let i = 0; i < data.length; i += 4) {
        const ground = luminance(data[i], data[i + 1], data[i + 2]);
        const [high, low] = text > ground ? [text, ground] : [ground, text];
        worst = Math.min(worst, (high + 0.05) / (low + 0.05));
      }
      return worst;
    },
    [shot, ink],
  );
}

module.exports = { paintedContrast };
