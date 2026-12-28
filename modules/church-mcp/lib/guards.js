// What every church tool that acts with the person's real authority shares
// (LGC-208, ADR 0004): the request it builds, the checks it makes first, and
// how an Apostrophe refusal becomes something Claude can read.
const rules = require('../../../lib/rules.js');
const tools = require('../../../lib/mcp-tools.js');

// Errors the church's modules throw to say "no, because of what you asked".
const ASKED_WRONG = new Set([ 'invalid', 'notfound', 'conflict' ]);

const DEMO_ONLY = 'The member tools work only on demo data, and this site\'s data is not marked as demo.';
const OFFICE_ONLY = 'Only the office can use this tool.';

module.exports = self => ({
  // The request a narrow, draft-only church tool saves and reads with: the
  // person who signed in, in draft mode, flagged `aposAi` so what Claude writes
  // is marked as Claude's (the bulletin shows "drafted by Claude"). The
  // contributor cap is not in it, and it is for the allow-listed tools only.
  actingReq(req) {
    const person = self.realUserOf(req);
    if (!person) {
      throw self.refuse('Sign in as a person to use this tool.');
    }
    return self.apos.task.getReq({
      user: person,
      mode: 'draft',
      aposAi: true,
      locale: req.locale
    });
  },

  requireOffice(req) {
    const person = self.realUserOf(req);
    if (!person || person.role !== 'admin') {
      throw self.refuse(OFFICE_ONLY);
    }
  },

  // Member data stays demo-only until the elders sign the data agreement (LGC-15).
  requireDemo() {
    const demo = self.apos.modules['church-demo'];
    if (!(demo && typeof demo.enabled === 'function' && demo.enabled() === true)) {
      throw self.refuse(DEMO_ONLY);
    }
  },

  // What the church's modules say when they refuse, in words Claude can say.
  translate(error) {
    if (error && error.name === 'aiToolError') {
      return error;
    }
    if (error && ASKED_WRONG.has(error.name)) {
      return self.refuse((error.data && error.data.message) || error.message);
    }
    if (error && error.name === 'forbidden') {
      return self.refuse('The site does not allow that for you.');
    }
    return error;
  },

  // An office tool: audited, the checks first (demo data, then the office), run
  // with the person's own request.
  async churchTool(name, req, args, { demo = false }, run) {
    return self.audited(name, req, args, async () => {
      try {
        if (demo) {
          self.requireDemo();
        }
        self.requireOffice(req);
        return await run(self.actingReq(req));
      } catch (error) {
        throw self.translate(error);
      }
    });
  },

  // A real date, or a refusal that says what is wanted.
  dateArg(name, value) {
    if (value !== undefined && !tools.validDate(value)) {
      throw self.refuse(`${name} must be a real date written YYYY-MM-DD.`);
    }
    return value;
  },

  bulletinSunday() {
    return rules.bulletinSunday();
  }
});
