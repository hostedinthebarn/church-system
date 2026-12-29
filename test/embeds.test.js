// The embed addresses (LGC-142): only the named providers are framed.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  videoEmbed, audioEmbed, coordinates, osmEmbedUrl, osmLargerUrl, googleDirectionsUrl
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

test('coordinates are numbers in range, else null', () => {
  assert.deepEqual(coordinates(29.9089828, -96.8567522), {
    latitude: 29.9089828,
    longitude: -96.8567522
  });
  assert.deepEqual(coordinates('30.5', '-96.25'), {
    latitude: 30.5,
    longitude: -96.25
  });
  for (const [ lat, lon ] of [ [ '', '' ], [ null, undefined ], [ 91, 0 ], [ 0, 181 ], [ 'x', 1 ], [ 1, 'javascript:1' ], [ NaN, 1 ] ]) {
    assert.equal(coordinates(lat, lon), null, `${lat},${lon}`);
  }
});

test('the map frame is OpenStreetMap\'s own, around the point, and nothing without coordinates', () => {
  const coords = coordinates(30, -96);
  const url = osmEmbedUrl(coords, 0.02);
  assert.ok(url.startsWith('https://www.openstreetmap.org/export/embed.html?bbox='));
  assert.ok(url.endsWith('&layer=mapnik&marker=30.000000%2C-96.000000'));
  assert.ok(url.includes(encodeURIComponent('-96.010000,29.995000,-95.990000,30.005000')));
  // A wider span makes a wider box; a silly span is held to a sane one
  assert.ok(osmEmbedUrl(coords, 0.08).includes(encodeURIComponent('-96.040000')));
  assert.ok(osmEmbedUrl(coords, 1e9).includes(encodeURIComponent('-98.500000')));
  assert.equal(osmEmbedUrl(null, 0.02), '');
  assert.equal(osmLargerUrl(coords), 'https://www.openstreetmap.org/?mlat=30&mlon=-96#map=16/30/-96');
  assert.equal(osmLargerUrl(null), '');
});

test('directions go to the street address, else the coordinates, encoded, and never to nothing', () => {
  const coords = coordinates(30, -96);
  assert.equal(googleDirectionsUrl('1 Main St, Town TX', coords), 'https://www.google.com/maps/dir/?api=1&destination=1%20Main%20St%2C%20Town%20TX');
  assert.equal(googleDirectionsUrl('', coords), 'https://www.google.com/maps/dir/?api=1&destination=30%2C-96');
  assert.equal(googleDirectionsUrl('a&b="><script>', null), 'https://www.google.com/maps/dir/?api=1&destination=a%26b%3D%22%3E%3Cscript%3E');
  assert.equal(googleDirectionsUrl('x'.repeat(500), null).length < 300, true);
  for (const raw of [ '', '   ', null, undefined ]) {
    assert.equal(googleDirectionsUrl(raw, null), '');
  }
});
