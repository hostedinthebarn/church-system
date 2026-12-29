// The address builders for the media blocks (LGC-216): only known services
// give an embed; anything else gives ''.
const test = require('node:test');
const assert = require('node:assert/strict');
const e = require('../lib/embeds.js');

test('youtube: watch, short, embed and youtu.be links give the no-cookie player', () => {
  const id = 'dQw4w9WgXcQ';
  for (const link of [
    `https://www.youtube.com/watch?v=${id}&t=3`,
    `https://youtu.be/${id}`,
    `https://m.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
    `https://www.youtube.com/live/${id}`
  ]) {
    assert.equal(e.youtubeEmbedUrl(link), `https://www.youtube-nocookie.com/embed/${id}?rel=0`, link);
  }
});

test('youtube: other hosts, schemes and bad ids give nothing', () => {
  for (const link of [ '', null, 'javascript:alert(1)', 'https://evil.example/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=short', 'https://www.youtube.com/watch?v="><script>', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'not a url' ]) {
    assert.equal(e.youtubeEmbedUrl(link), '', String(link));
  }
});

test('audio: SoundCloud, Apple Podcasts and files play; the rest is a link', () => {
  const sc = e.audioSource('https://soundcloud.com/a/b?x=1&y=2');
  assert.equal(sc.kind, 'iframe');
  assert.ok(sc.src.startsWith('https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fa%2Fb%3Fx%3D1%26y%3D2'));
  const ap = e.audioSource('https://podcasts.apple.com/us/podcast/x/id123?i=456');
  assert.equal(ap.src, 'https://embed.podcasts.apple.com/us/podcast/x/id123?i=456');
  assert.deepEqual(e.audioSource('https://example.org/sermon.MP3'), {
    kind: 'file',
    src: 'https://example.org/sermon.MP3'
  });
  for (const bad of [ '', 'ftp://x.org/a.mp3', 'https://example.org/page', 'https://soundcloud.com.evil.example/a', 'javascript:1' ]) {
    assert.equal(e.audioSource(bad).kind, '', bad);
  }
});

test('map: coordinates are validated and the map links are built from them', () => {
  assert.equal(e.coordinates('', ''), null);
  assert.equal(e.coordinates(null, 5), null);
  assert.equal(e.coordinates(91, 0), null);
  assert.equal(e.coordinates(0, -181), null);
  assert.equal(e.coordinates('abc', 1), null);
  const c = e.coordinates(29.5, '-96.5');
  assert.deepEqual(c, {
    latitude: 29.5,
    longitude: -96.5
  });
  assert.equal(e.osmEmbedUrl(null, 0.02), '');
  const osm = e.osmEmbedUrl(c, 0.02);
  assert.match(osm, /^https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=-96\.510000%2C29\.495000%2C-96\.490000%2C29\.505000&layer=mapnik&marker=29\.500000%2C-96\.500000$/);
  assert.match(e.osmLargerUrl(c), /^https:\/\/www\.openstreetmap\.org\/\?mlat=29\.5&mlon=-96\.5/);
  assert.equal(e.osmLargerUrl(null), '');
});

test('map: directions use the address, else the coordinates, else nothing', () => {
  assert.equal(e.googleDirectionsUrl('1 Main St, Town', null), 'https://www.google.com/maps/dir/?api=1&destination=1%20Main%20St%2C%20Town');
  assert.equal(e.googleDirectionsUrl('', { latitude: 1, longitude: 2 }), 'https://www.google.com/maps/dir/?api=1&destination=1%2C2');
  assert.equal(e.googleDirectionsUrl('', null), '');
});
