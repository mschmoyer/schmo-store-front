/**
 * @jest-environment node
 */

import { toLine, toPlainText } from '../text';

/** Everything a browser could still read as the start of a tag. */
const TAG = /<[a-z/!?]/i;

describe('toPlainText', () => {
  it('keeps paragraphs, line breaks and lists', () => {
    expect(toPlainText('<p>Light&nbsp;cap.</p><p>Washes<br>well.</p><ul><li>Cotton</li><li>One size</li></ul>', 500)).toBe(
      'Light cap.\n\nWashes\nwell.\n\n- Cotton\n\n- One size'
    );
  });

  it('drops scripts, styles and anything else that is not prose', () => {
    expect(
      toPlainText('Cap<script>alert(1)</script><style>p{}</style><svg><text>x</text></svg><noscript>y</noscript>', 500)
    ).toBe('Cap');
  });

  it.each([
    '<img src=x onerror=alert(1)>Cap',
    '&lt;img src=x onerror=alert(1)&gt;Cap',
    '&amp;lt;img src=x onerror=alert(1)&amp;gt;Cap',
    '&amp;amp;lt;script&amp;amp;gt;alert(1)&amp;amp;lt;/script&amp;amp;gt;Cap',
    '<<script>script>alert(1)<</script>/script>Cap',
    '<scr<script></script>ipt>Cap',
    'Cap<!--><img src=x onerror=alert(1)>-->',
    'Cap <svg/onload=alert(1)',
    'Cap<<<<img src=x>',
  ])('leaves nothing that can become a tag in %s', (input) => {
    const text = toPlainText(input, 500);
    expect(text).not.toMatch(TAG);
    expect(text).toContain('Cap');
  });

  it('reads a description that was escaped before it was published', () => {
    expect(toPlainText('&lt;p&gt;Light cap.&lt;/p&gt;', 500)).toBe('Light cap.');
    expect(toPlainText('&amp;lt;p&amp;gt;Light &amp;amp; warm.&amp;lt;/p&amp;gt;', 500)).toBe('Light & warm.');
  });

  it('leaves a less-than sign that is only a less-than sign', () => {
    expect(toPlainText('Fits heads &lt; 60 cm', 500)).toBe('Fits heads < 60 cm');
  });

  it('removes characters that disguise text, and keeps the ones languages need', () => {
    expect(toPlainText('C\u202Eap\u200B\u0000', 50)).toBe('Cap');
    expect(toPlainText('👩\u200D🔧', 50)).toBe('👩\u200D🔧');
  });

  it('cuts to length without splitting a character', () => {
    expect(toPlainText('ab😀', 3)).toBe('ab');
  });

  it.each([
    ['nesting', '<div>'.repeat(200_000)],
    ['brackets', '<'.repeat(300_000)],
    ['entities', '&amp;'.repeat(60_000)],
    ['spaces', `a${' '.repeat(300_000)}b`],
    ['newlines', '\n '.repeat(150_000)],
    ['unclosed tags', '<a href="'.repeat(30_000)],
  ])('is quick with hostile %s', (_name, input) => {
    const started = performance.now();
    toPlainText(input, 20_000);
    expect(performance.now() - started).toBeLessThan(1_500);
  });
});

describe('toLine', () => {
  it('is one line', () => {
    expect(toLine('<b>Trail</b>\n  <i>Cap</i>', 50)).toBe('Trail Cap');
  });
});
