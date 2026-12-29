// Address builders for the embedded media blocks (LGC-216). These are the
// third-party services' own endpoints, not a church's values: what a church
// supplies (a video link, a track, coordinates, an address) comes in as an
// argument. Every function returns '' for input it doesn't accept, so a block
// never renders an embed from a bad or unexpected address.

const YOUTUBE_HOSTS = new Set([ 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'youtube-nocookie.com' ]);
const ID = /^[A-Za-z0-9_-]{11}$/;
const AUDIO_FILE = /\.(mp3|m4a|aac|ogg|oga|wav)$/i;

function parse(value) {
  try {
    const url = new URL(String(value || '').trim());
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch (e) {
    return null;
  }
}

// The 11-character video id from a watch, short, embed, live or youtu.be link.
function youtubeId(value) {
  const url = parse(value);
  if (!url || !YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) {
    return '';
  }
  const parts = url.pathname.split('/').filter(Boolean);
  let id = '';
  if (url.hostname.toLowerCase() === 'youtu.be') {
    id = parts[0];
  } else if ([ 'embed', 'shorts', 'live', 'v' ].includes(parts[0])) {
    id = parts[1];
  } else if (parts[0] === 'watch') {
    id = url.searchParams.get('v');
  }
  return ID.test(id || '') ? id : '';
}

// The privacy-enhanced player: no cookies until the visitor plays it.
function youtubeEmbedUrl(value) {
  const id = youtubeId(value);
  return id ? `https://www.youtube-nocookie.com/embed/${id}?rel=0` : '';
}

// How to play an audio address: a SoundCloud page, an Apple Podcasts page, or
// a direct audio file. Anything else is { kind: '' } and shows only a link.
function audioSource(value) {
  const url = parse(value);
  if (!url) {
    return {
      kind: '',
      src: ''
    };
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (host === 'soundcloud.com' || host === 'on.soundcloud.com') {
    return {
      kind: 'iframe',
      height: 166,
      src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(url.href)}&visual=false`
    };
  }
  if (host === 'podcasts.apple.com') {
    return {
      kind: 'iframe',
      height: 175,
      src: `https://embed.podcasts.apple.com${url.pathname}${url.search}`
    };
  }
  if (AUDIO_FILE.test(url.pathname)) {
    return {
      kind: 'file',
      src: url.href
    };
  }
  return {
    kind: '',
    src: ''
  };
}

const number = value => (value === '' || value === null || value === undefined ? NaN : Number(value));

// Valid coordinates or null.
function coordinates(latitude, longitude) {
  const lat = number(latitude);
  const lon = number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { latitude: lat, longitude: lon }
    : null;
}

// OpenStreetMap's own embeddable map: a box around the point. `span` is the
// box's width in degrees (smaller zooms in).
function osmEmbedUrl(coords, span) {
  if (!coords) {
    return '';
  }
  const half = Math.min(Math.max(Number(span) || 0.01, 0.001), 5) / 2;
  const { latitude: lat, longitude: lon } = coords;
  const box = [ lon - half, lat - half / 2, lon + half, lat + half / 2 ].map(n => n.toFixed(6)).join(',');
  return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(box)}&layer=mapnik&marker=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
}

// The "larger map" link under the embed.
function osmLargerUrl(coords) {
  return coords
    ? `https://www.openstreetmap.org/?mlat=${coords.latitude}&mlon=${coords.longitude}#map=16/${coords.latitude}/${coords.longitude}`
    : '';
}

// Google Maps directions to the church: the street address if there is one,
// else the coordinates.
function googleDirectionsUrl(address, coords) {
  const destination = String(address || '').trim() || (coords ? `${coords.latitude},${coords.longitude}` : '');
  return destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : '';
}

module.exports = {
  youtubeId,
  youtubeEmbedUrl,
  audioSource,
  coordinates,
  osmEmbedUrl,
  osmLargerUrl,
  googleDirectionsUrl
};
