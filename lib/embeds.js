// Addresses for the embedded players and the map (LGC-142, LGC-220). An editor pastes the
// address they copied from the browser; only these providers are accepted, so a
// block can never frame an arbitrary site. Each function returns the address to
// frame, or '' when the input isn't one of the providers' own.
const YOUTUBE_HOSTS = new Set([ 'youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'youtube-nocookie.com', 'www.youtube-nocookie.com' ]);
const VIMEO_HOSTS = new Set([ 'vimeo.com', 'www.vimeo.com', 'player.vimeo.com' ]);
const SOUNDCLOUD_HOSTS = new Set([ 'soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com', 'api.soundcloud.com' ]);
const YOUTUBE_ID = /^[\w-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;
const MAX_ADDRESS = 200;

function parse(raw) {
  try {
    const url = new URL(String(raw || '').trim());
    return [ 'https:', 'http:' ].includes(url.protocol) ? url : null;
  } catch (e) {
    return null;
  }
}

function youtubeId(url) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (url.hostname === 'youtu.be') {
    return parts[0];
  }
  if (parts[0] === 'watch') {
    return url.searchParams.get('v');
  }
  return [ 'embed', 'shorts', 'live', 'v' ].includes(parts[0]) ? parts[1] : null;
}

function videoEmbed(raw) {
  const url = parse(raw);
  if (!url) {
    return '';
  }
  if (YOUTUBE_HOSTS.has(url.hostname)) {
    const id = youtubeId(url);
    return YOUTUBE_ID.test(id || '') ? `https://www.youtube-nocookie.com/embed/${id}` : '';
  }
  if (VIMEO_HOSTS.has(url.hostname)) {
    const id = url.pathname.split('/').filter(Boolean).find(part => VIMEO_ID.test(part));
    return id ? `https://player.vimeo.com/video/${id}` : '';
  }
  return '';
}

function audioEmbed(raw) {
  const url = parse(raw);
  if (!url || !SOUNDCLOUD_HOSTS.has(url.hostname) || url.pathname.length < 2) {
    return '';
  }
  const track = `https://${url.hostname}${url.pathname}`;
  return `https://w.soundcloud.com/player/?url=${encodeURIComponent(track)}&visual=true`;
}

const number = value => (value === '' || value === null || value === undefined ? NaN : Number(value));

// Valid coordinates, or null.
function coordinates(latitude, longitude) {
  const lat = number(latitude);
  const lon = number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? {
      latitude: lat,
      longitude: lon
    }
    : null;
}

// OpenStreetMap's own embeddable map: a box around the point, with a marker. `span`
// is the box's width in degrees of longitude (smaller zooms in).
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

// Google Maps directions to the church: its street address if there is one, else
// the coordinates. Never longer than a street address can be.
function googleDirectionsUrl(address, coords) {
  const text = String(address || '').trim().slice(0, MAX_ADDRESS);
  const destination = text || (coords ? `${coords.latitude},${coords.longitude}` : '');
  return destination
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`
    : '';
}

module.exports = {
  videoEmbed,
  audioEmbed,
  coordinates,
  osmEmbedUrl,
  osmLargerUrl,
  googleDirectionsUrl
};
