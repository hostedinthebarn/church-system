// The embed addresses (LGC-142): only the named providers are framed.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  videoEmbed, audioEmbed, mapEmbed, mapLink
} = require('../lib/embeds.js');

const YT = 'https://www.youtube-nocookie.com/embed/OZ6ARcuD20A';

test('YouTube addresses of every shape become the privacy-friendly embed', () => {
  for (const raw of [
    'https://www.youtube.com/watch?v=OZ6ARcuD20A',
    'https://youtube.com/watch?v=OZ6ARcuD20A&t=5s',
    'https://m.youtube.com/watch?v=OZ6ARcuD20A',
    'https://youtu.be/OZ6ARcuD20A?si=abc',
    'https://www.youtube.com/embed/OZ6ARcuD20A?feature=oembed',
    'https://www.youtube.com/shorts/OZ6ARcuD20A',
    '  http://www.youtube.com/live/OZ6ARcuD20A  '
  ]) {
    assert.equal(videoEmbed(raw), YT, raw);
  }
});

test('Vimeo addresses become the player', () => {
  assert.equal(videoEmbed('https://vimeo.com/123456789'), 'https://player.vimeo.com/video/123456789');
  assert.equal(videoEmbed('https://player.vimeo.com/video/42'), 'https://player.vimeo.com/video/42');
});

test('anything else is refused: other hosts, look-alikes, bad ids, other schemes', () => {
  for (const raw of [
    '', null, undefined, 'not a url', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://www.youtube.com/watch?v=OZ6ARcuD20A',
    'https://evil.example/watch?v=OZ6ARcuD20A', 'https://www.youtube.com.evil.example/watch?v=OZ6ARcuD20A',
    'https://evil.example/https://www.youtube.com/watch?v=OZ6ARcuD20A',
    'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/watch?v=OZ6ARcuD20A"onload="x',
    'https://www.youtube.com/', 'https://vimeo.com/notanumber', 'https://soundcloud.com/a/b'
  ]) {
    assert.equal(videoEmbed(raw), '', String(raw));
  }
});

test('SoundCloud tracks, sets and playlists become the player, and only those', () => {
  const player = 'https://w.soundcloud.com/player/?url=';
  assert.equal(audioEmbed('https://soundcloud.com/some-user/sets/a-set?si=1'),
    `${player}${encodeURIComponent('https://soundcloud.com/some-user/sets/a-set')}&visual=true`);
  assert.equal(audioEmbed('https://api.soundcloud.com/playlists/119544037'),
    `${player}${encodeURIComponent('https://api.soundcloud.com/playlists/119544037')}&visual=true`);
  for (const raw of [ '', 'https://soundcloud.com/', 'https://evil.example/soundcloud.com/a', 'https://soundcloud.com.evil.example/a/b', 'javascript:1', 'https://www.youtube.com/watch?v=OZ6ARcuD20A' ]) {
    assert.equal(audioEmbed(raw), '', raw);
  }
});

test('a map is made from an address, encoded, and refuses empty or long text', () => {
  assert.equal(mapEmbed('1 Main St, Town TX'), 'https://www.google.com/maps?q=1%20Main%20St%2C%20Town%20TX&output=embed');
  assert.equal(mapLink('1 Main St'), 'https://www.google.com/maps/search/?api=1&query=1%20Main%20St');
  assert.equal(mapEmbed('a&output=x"><script>'), 'https://www.google.com/maps?q=a%26output%3Dx%22%3E%3Cscript%3E&output=embed');
  for (const raw of [ '', '   ', null, undefined, 'x'.repeat(201) ]) {
    assert.equal(mapEmbed(raw), '');
    assert.equal(mapLink(raw), '');
  }
});
