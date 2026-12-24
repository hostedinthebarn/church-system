// With the real MCP module in the app, the bulletin module adds its prefill
// tool to it (LGC-160), and no tool can publish or sign off.
const test = require('node:test');
const assert = require('node:assert/strict');
const { start, destroy } = require('./helpers.js');

let apos;
const site = require('../sites/la-grange/config.js');

test.before(async () => {
  apos = await start({
    '@hostedinthebarn/apostrophe-mcp': {
      options: {
        timeZone: site.timeZone,
        content: { timeZone: site.timeZone },
        oauth: {
          siteName: site.shortName,
          loginUrl: '/sign-in'
        },
        tasksModule: 'tasks',
        memberTools: false
      }
    }
  });
});
test.after(async () => {
  await destroy(apos);
});

test('the real MCP lists bulletin_prefill_week beside the bulletin tools, and the tool starts a draft as the office', async () => {
  const { tools } = apos.mcp;
  assert.ok(tools.has('bulletin_prefill_week'));
  assert.ok(tools.has('bulletin_get_week') && tools.has('bulletin_update_draft'));
  for (const name of tools.keys()) {
    assert.ok(!/sign|publish|print|status/i.test(name), `${name} must not be able to sign off or publish`);
  }
  const admin = await apos.user.find(apos.task.getReq(), { username: 'prefill-office' }).toObject() ||
    await apos.user.insert(apos.task.getReq(), {
      ...apos.user.newInstance(),
      title: 'Prefill Office',
      username: 'prefill-office',
      password: require('node:crypto').randomBytes(16).toString('hex'),
      email: 'prefill-office@example.com',
      role: 'admin'
    });
  const result = await tools.get('bulletin_prefill_week').handler(null, { weekOf: '2027-03-07' }, {
    user: admin,
    audit() {}
  });
  assert.equal(result.weekOf, '2027-03-07');
  assert.equal(result.status, 'draft');
  assert.equal(result.readyToSignOff, false);
});
