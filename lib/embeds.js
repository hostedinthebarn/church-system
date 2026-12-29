// Addresses for the embedded players and the map (LGC-142). An editor pastes the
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

function validAddress(address) {
  const text = String(address || '').trim();
  return text && text.length <= MAX_ADDRESS ? text : '';
}

function mapEmbed(address) {
  const text = validAddress(address);
  return text ? `https://www.google.com/maps?q=${encodeURIComponent(text)}&output=embed` : '';
}

function mapLink(address) {
  const text = validAddress(address);
  return text ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}` : '';
}

module.exports = {
  videoEmbed,
  audioEmbed,
  mapEmbed,
  mapLink
};
