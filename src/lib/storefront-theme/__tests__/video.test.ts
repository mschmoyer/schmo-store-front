/** Video links are merchant input that ends up in an `iframe`, so these are mostly refusals. */
import { embedUrl, parseVideoLink } from '../video';

describe('parseVideoLink', () => {
  it.each([
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
    'https://m.youtube.com/watch?list=abc&v=dQw4w9WgXcQ',
    'https://youtu.be/dQw4w9WgXcQ?si=xyz',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    '  HTTPS://WWW.YOUTUBE.COM/watch?v=dQw4w9WgXcQ  ',
  ])('reads %s', (link) => {
    expect(parseVideoLink(link)).toEqual({ provider: 'youtube', id: 'dQw4w9WgXcQ' });
  });

  it.each([
    ['https://vimeo.com/76979871', { provider: 'vimeo', id: '76979871' }],
    ['https://vimeo.com/76979871/abc123def0', { provider: 'vimeo', id: '76979871', hash: 'abc123def0' }],
    ['https://player.vimeo.com/video/76979871?h=abc123def0', { provider: 'vimeo', id: '76979871', hash: 'abc123def0' }],
    ['https://vimeo.com/76979871?h=%22%3E%3Cscript', { provider: 'vimeo', id: '76979871' }],
    ['https://cdn.example.com/a/clip.MP4?sig=1', { provider: 'file', src: 'https://cdn.example.com/a/clip.MP4?sig=1', mime: 'video/mp4' }],
    ['https://cdn.example.com/clip.webm', { provider: 'file', src: 'https://cdn.example.com/clip.webm', mime: 'video/webm' }],
  ])('reads %s', (link, expected) => {
    expect(parseVideoLink(link)).toEqual(expected);
  });

  it.each([
    '',
    'javascript:alert(1)',
    'javascript://youtube.com/watch?v=dQw4w9WgXcQ',
    'data:video/mp4;base64,AAAA',
    'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
    '//youtube.com/watch?v=dQw4w9WgXcQ',
    '/local/clip.mp4',
    'www.youtube.com/watch?v=dQw4w9WgXcQ',
    // Other hosts and lookalikes.
    'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
    'https://evilyoutube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.co/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com./watch?v=dQw4w9WgXcQ',
    'https://уoutube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
    'https://evil.example@youtube.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com:8443/watch?v=dQw4w9WgXcQ',
    'https://evil.example/?u=https://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://evil.example\\@youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com\\@evil.example/x.mp4',
    'https://vimeo.com.evil.example/76979871',
    // Path and query tricks.
    'https://www.youtube.com/embed/dQw4w9WgXcQ/../../redirect',
    'https://www.youtube.com/embed/dQw4w9WgXcQ%2F..%2Fx',
    'https://www.youtube.com/embed/dQw4w9WgXcQextra',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&v=aaaaaaaaaaa',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x',
    'https://www.youtube.com/redirect?q=https://evil.example',
    'https://youtu.be/dQw4w9WgXcQ/extra',
    'https://vimeo.com/channels/staffpicks',
    'https://vimeo.com/76979871/settings',
    'https://player.vimeo.com/video/76979871/../../x',
    'https://cdn.example.com/clip.mov',
    'https://cdn.example.com/page?file=clip.mp4',
    'https://cdn.example.com/clip.mp4\n.evil',
    `https://cdn.example.com/${'a'.repeat(3000)}.mp4`,
  ])('refuses %j', (link) => {
    expect(parseVideoLink(link)).toBeNull();
  });

  it('refuses anything that is not a string', () => {
    for (const value of [undefined, null, 5, {}, ['https://youtu.be/dQw4w9WgXcQ']]) {
      expect(parseVideoLink(value)).toBeNull();
    }
  });

  it('builds the player address from the id alone', () => {
    expect(embedUrl({ provider: 'youtube', id: 'dQw4w9WgXcQ' })).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0&playsinline=1',
    );
    expect(embedUrl({ provider: 'vimeo', id: '76979871', hash: 'abc123def0' })).toBe(
      'https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=abc123def0',
    );
  });
});
