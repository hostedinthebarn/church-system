// Apostrophe's own trustProxy() sets Express's "trust proxy" to `true`, which
// believes the LEFTMOST X-Forwarded-For entry. A visitor can write that entry,
// so req.ip (and every rate limit that counts it) could be faked. Here the
// option is a hop count: `trustProxy: 1` trusts one proxy (the tunnel) and
// takes the entry that proxy's edge appended. Checked against the live tunnel
// on 2026-12-01 (see app.js).
module.exports = {
  methods(self) {
    return {
      trustProxy() {
        const hops = self.options.trustProxy;
        if (hops) {
          self.apos.app.set('trust proxy', hops);
        }
      }
    };
  }
};
