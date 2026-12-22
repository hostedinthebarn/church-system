// The Mailchimp interface (LGC-181). Our code builds the email HTML and leaves
// a draft campaign for a person to review and send (mailchimp-api.md). A send
// exists only for the emergency email and is fenced in below.
//
// CHURCH_MAILCHIMP=mock | live | off   (default off: every call throws)
// MAILCHIMP_API_BASE   e.g. the mock's URL, or the account's real v3 base
// MAILCHIMP_CREDENTIAL    server-side only, never in a file
// MAILCHIMP_LIST_ID    the audience
// MAILCHIMP_LIVE_LIST_ALLOWLIST   live sends are refused unless MAILCHIMP_LIST_ID
//   is in this comma-separated list (Gary, 2026-12-16)
// Nothing about the church or Mailchimp's host is written here: it all comes
// from the environment, and test/mailchimp-config.test.js keeps it so.

const MODES = [ 'mock', 'live', 'off' ];

function parseList(raw) {
  return String(raw || '').split(/[\s,;]+/).filter(Boolean);
}

function mailchimpConfigFromEnv(env = process.env) {
  const mode = (env.CHURCH_MAILCHIMP || 'off').toLowerCase();
  if (!MODES.includes(mode)) {
    throw new Error(`CHURCH_MAILCHIMP must be "mock", "live" or "off", not "${mode}"`);
  }
  return {
    mode,
    base: String(env.MAILCHIMP_API_BASE || '').replace(/\/+$/, ''),
    credential: env.MAILCHIMP_CREDENTIAL || '',
    listId: env.MAILCHIMP_LIST_ID || '',
    liveListAllowlist: parseList(env.MAILCHIMP_LIVE_LIST_ALLOWLIST)
  };
}

function createMailchimpClient(config, options = {}) {
  const { fetchImpl = globalThis.fetch, timeoutMs = 15000 } = options;
  const { mode } = config;

  function need(name, value) {
    if (!value) {
      throw new Error(`Mailchimp needs ${name}`);
    }
    return value;
  }

  async function call(method, path, body) {
    if (mode === 'off') {
      throw new Error('Mailchimp is off (CHURCH_MAILCHIMP=off)');
    }
    const base = need('MAILCHIMP_API_BASE', config.base);
    const key = need('MAILCHIMP_CREDENTIAL', config.credential);
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        // HTTP Basic with any user name: how Mailchimp documents credential auth.
        authorization: `Basic ${Buffer.from(`church-system:${key}`).toString('base64')}`,
        'content-type': 'application/json'
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!response.ok) {
      // The body can echo the request, so keep the status and Mailchimp's title only.
      const problem = await response.json().catch(() => ({}));
      const error = new Error(`Mailchimp refused ${method} ${path} (HTTP ${response.status}${problem.title ? `: ${problem.title}` : ''})`);
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  const listId = () => need('MAILCHIMP_LIST_ID', config.listId);
  const enc = encodeURIComponent;

  return {
    mode,
    ping: () => call('GET', '/ping'),
    getList: () => call('GET', `/lists/${enc(listId())}`),
    listMembers: ({
      count = 100, offset = 0, status
    } = {}) => call(
      'GET',
      `/lists/${enc(listId())}/members?count=${count}&offset=${offset}${status ? `&status=${enc(status)}` : ''}`
    ),
    addMember: member => call('POST', `/lists/${enc(listId())}/members`, member),

    // The normal path: a draft, content, a readiness check and a test send.
    // It never sends to the list. A person presses Send in Mailchimp.
    async createDraft({
      subject, fromName, replyTo, html, text, testEmails = []
    }) {
      const campaign = await call('POST', '/campaigns', {
        type: 'regular',
        recipients: { list_id: listId() },
        settings: {
          subject_line: subject,
          title: subject,
          from_name: fromName,
          reply_to: replyTo
        }
      });
      await call('PUT', `/campaigns/${enc(campaign.id)}/content`, {
        html,
        plain_text: text
      });
      const checklist = await call('GET', `/campaigns/${enc(campaign.id)}/send-checklist`);
      if (checklist.is_ready && testEmails.length) {
        await call('POST', `/campaigns/${enc(campaign.id)}/actions/test`, {
          test_emails: testEmails,
          send_type: 'html'
        });
      }
      return {
        id: campaign.id,
        status: campaign.status,
        ready: checklist.is_ready,
        problems: checklist.items.filter(i => i.type !== 'success').map(i => i.heading)
      };
    },

    // The emergency email only. `confirm: true` is required so a stray call
    // can't send. Live sends are refused unless the list is on the allowlist.
    async sendNow(campaignId, { confirm } = {}) {
      if (confirm !== true) {
        throw new Error('sendNow needs { confirm: true }');
      }
      if (mode === 'live' && !config.liveListAllowlist.includes(config.listId)) {
        throw new Error('Live Mailchimp sends are refused: MAILCHIMP_LIST_ID is not in MAILCHIMP_LIVE_LIST_ALLOWLIST');
      }
      return call('POST', `/campaigns/${enc(campaignId)}/actions/send`);
    }
  };
}

function mailchimpFromEnv(env = process.env, options) {
  return createMailchimpClient(mailchimpConfigFromEnv(env), options);
}

module.exports = {
  createMailchimpClient,
  mailchimpConfigFromEnv,
  mailchimpFromEnv
};
