// A local fake of the Mailchimp Marketing API v3 subset the church send uses
// (LGC-181): ping, lists, members, campaigns, content, send-checklist, test
// send and send. In memory, no network beyond its own port.
//
// Fidelity notes: errors use Mailchimp's problem-detail shape; a campaign made
// through the API is `status: save` until sent; send-checklist fails without
// content, an unsubscribe merge tag and a list. Anything the real API does that
// is not listed here is NOT mocked: run the contract suite against a real test
// account (LGC-184) to find the gaps.
const http = require('node:http');
const crypto = require('node:crypto');
const {
  MOCK_CREDENTIAL, MOCK_LIST_ID, fixtureLists, fixtureMembers
} = require('./fixtures');

function createMailchimpMock({ credential = MOCK_CREDENTIAL } = {}) {
  const lists = new Map(fixtureLists().map(l => [ l.id, l ]));
  const members = new Map([ [ MOCK_LIST_ID, fixtureMembers() ] ]);
  const campaigns = new Map();
  const content = new Map();
  const log = {
    tests: [],
    sends: [],
    requests: []
  };

  const problem = (status, title, detail) => ({
    status,
    body: {
      type: 'https://mailchimp.com/developer/marketing/docs/errors/',
      title,
      status,
      detail,
      instance: crypto.randomUUID()
    }
  });

  function authorised(req) {
    const header = req.headers.authorization || '';
    let key = '';
    // HTTP Basic: any user name, then the key. What our client sends.
    if (header.startsWith('Basic ')) {
      key = Buffer.from(header.slice(6), 'base64').toString().split(':').slice(1).join(':');
    }
    return key === credential;
  }

  function checklist(id) {
    const c = campaigns.get(id);
    const body = (content.get(id) || {}).html || '';
    const items = [
      {
        type: c.recipients.list_id ? 'success' : 'error',
        id: 'recipients',
        heading: 'Recipients',
        details: c.recipients.list_id ? 'Audience set.' : 'Add an audience.'
      },
      {
        type: body ? 'success' : 'error',
        id: 'content',
        heading: 'Content',
        details: body ? 'Content added.' : 'Add content.'
      },
      {
        type: /\*\|UNSUB\|\*|unsubscribe/i.test(body) ? 'success' : 'error',
        id: 'unsubscribe',
        heading: 'Unsubscribe link',
        details: 'The email needs an unsubscribe link (*|UNSUB|*).'
      },
      {
        type: c.settings.subject_line ? 'success' : 'error',
        id: 'subject',
        heading: 'Subject',
        details: c.settings.subject_line ? 'Subject set.' : 'Add a subject line.'
      }
    ];
    return {
      is_ready: items.every(i => i.type === 'success'),
      items
    };
  }

  function route(req, path, query, json) {
    const method = req.method;
    let m;
    if (method === 'GET' && path === '/ping') {
      return {
        status: 200,
        body: { health_status: 'Everything\'s Chimpy!' }
      };
    }
    if (method === 'GET' && (m = path.match(/^\/lists\/([^/]+)$/))) {
      const list = lists.get(m[1]);
      return list
        ? {
          status: 200,
          body: list
        }
        : problem(404, 'Resource Not Found', 'The requested resource could not be found.');
    }
    if ((m = path.match(/^\/lists\/([^/]+)\/members$/))) {
      const list = members.get(m[1]);
      if (!list) {
        return problem(404, 'Resource Not Found', 'The requested resource could not be found.');
      }
      if (method === 'GET') {
        const count = Math.min(Number(query.get('count')) || 10, 1000);
        const offset = Number(query.get('offset')) || 0;
        const status = query.get('status');
        const filtered = status ? list.filter(x => x.status === status) : list;
        return {
          status: 200,
          body: {
            members: filtered.slice(offset, offset + count),
            total_items: filtered.length
          }
        };
      }
      if (method === 'POST') {
        const email = String(json.email_address || '').toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[a-z]+$/.test(email)) {
          return problem(400, 'Invalid Resource', 'Please provide a valid email address.');
        }
        if (list.some(x => x.email_address === email)) {
          return problem(400, 'Member Exists', `${email} is already a list member.`);
        }
        const member = {
          email_address: email,
          status: json.status || 'subscribed',
          merge_fields: json.merge_fields || {}
        };
        list.push(member);
        return {
          status: 200,
          body: member
        };
      }
    }
    if (method === 'POST' && path === '/campaigns') {
      if (!json.recipients || !lists.has(json.recipients.list_id)) {
        return problem(400, 'Invalid Resource', 'The resource submitted could not be validated: recipients.list_id.');
      }
      const id = crypto.randomBytes(5).toString('hex');
      const campaign = {
        id,
        type: json.type || 'regular',
        status: 'save',
        recipients: { list_id: json.recipients.list_id },
        settings: {
          subject_line: '',
          from_name: '',
          reply_to: '',
          ...json.settings
        },
        create_time: new Date().toISOString()
      };
      campaigns.set(id, campaign);
      return {
        status: 200,
        body: campaign
      };
    }
    if ((m = path.match(/^\/campaigns\/([^/]+)(\/.*)?$/))) {
      const campaign = campaigns.get(m[1]);
      if (!campaign) {
        return problem(404, 'Resource Not Found', 'The requested resource could not be found.');
      }
      const sub = m[2] || '';
      if (method === 'GET' && !sub) {
        return {
          status: 200,
          body: campaign
        };
      }
      if (sub === '/content') {
        if (method === 'PUT') {
          if (typeof json.html !== 'string' && typeof json.plain_text !== 'string') {
            return problem(400, 'Invalid Resource', 'Content needs html or plain_text.');
          }
          content.set(m[1], {
            ...content.get(m[1]),
            html: json.html,
            plain_text: json.plain_text
          });
        }
        if (method === 'PUT' || method === 'GET') {
          const c = content.get(m[1]) || {};
          return {
            status: 200,
            body: {
              html: c.html || '',
              plain_text: c.plain_text || ''
            }
          };
        }
      }
      if (method === 'GET' && sub === '/send-checklist') {
        return {
          status: 200,
          body: checklist(m[1])
        };
      }
      if (method === 'POST' && sub === '/actions/test') {
        const emails = json.test_emails;
        if (!Array.isArray(emails) || !emails.length || emails.length > 5 ||
          ![ 'html', 'plaintext' ].includes(json.send_type)) {
          return problem(400, 'Invalid Resource', 'test_emails (1 to 5) and send_type are required.');
        }
        log.tests.push({
          campaign: m[1],
          test_emails: emails
        });
        return { status: 204 };
      }
      if (method === 'POST' && sub === '/actions/send') {
        if (campaign.status !== 'save') {
          return problem(400, 'Bad Request', 'This campaign was already sent.');
        }
        const ready = checklist(m[1]);
        if (!ready.is_ready) {
          return problem(400, 'Bad Request', 'Your campaign is not ready to send.');
        }
        campaign.status = 'sent';
        const recipients = members.get(campaign.recipients.list_id)
          .filter(x => x.status === 'subscribed')
          .map(x => x.email_address);
        log.sends.push({
          campaign: m[1],
          recipients,
          subject: campaign.settings.subject_line
        });
        return { status: 204 };
      }
    }
    return problem(404, 'Resource Not Found', 'The requested resource could not be found.');
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock.invalid');
      const path = url.pathname.replace(/^\/3\.0/, '');
      let result;
      let json = {};
      try {
        json = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      } catch {
        result = problem(400, 'Invalid Resource', 'The request body is not valid JSON.');
      }
      if (!result && url.pathname === '/__mock/state') {
        result = {
          status: 200,
          body: {
            tests: log.tests,
            sends: log.sends,
            campaigns: [ ...campaigns.values() ]
          }
        };
      } else if (!result && !authorised(req)) {
        result = problem(401, 'API Key Invalid', 'Your credential may be invalid, or you\'ve attempted to access the wrong datacenter.');
      } else if (!result) {
        log.requests.push(`${req.method} ${path}`);
        result = route(req, path, url.searchParams, json);
      }
      res.statusCode = result.status;
      if (result.body === undefined) {
        res.end();
        return;
      }
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(result.body));
    });
  });

  return {
    log,
    campaigns,
    // Resolves to the base URL the client is configured with.
    async listen(port = 0, host = '127.0.0.1') {
      await new Promise(resolve => server.listen(port, host, resolve));
      return `http://${host}:${server.address().port}/3.0`;
    },
    close() {
      return new Promise(resolve => server.close(resolve));
    }
  };
}

module.exports = {
  createMailchimpMock,
  MOCK_CREDENTIAL,
  MOCK_LIST_ID
};
