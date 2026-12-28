// Claude finds out how to sign in from these public addresses. Apostrophe
// 4.35 once started answering 404 on one of them, and nothing noticed: the page
// checks passed while Claude could no longer be connected to the site.
//
// It starts where Claude does: a request with no token gets a 401 whose header
// names the resource's metadata, and that names the server that signs people in.
const { test, expect } = require('@playwright/test');

test('Claude can find the sign-in addresses', async ({ request }) => {
  const challenge = await request.post('/api/v1/@apostrophecms/mcp');
  expect(challenge.status()).toBe(401);
  const named = /resource_metadata="([^"]+)"/.exec(challenge.headers()['www-authenticate']);
  expect(named, 'the 401 names the resource metadata').not.toBeNull();

  const resource = await request.get(new URL(named[1]).pathname);
  expect(resource.status()).toBe(200);
  expect((await resource.json()).authorization_servers).toHaveLength(1);

  const server = await request.get('/.well-known/oauth-authorization-server');
  expect(server.status()).toBe(200);
  const found = await server.json();
  for (const key of [ 'issuer', 'authorization_endpoint', 'token_endpoint', 'registration_endpoint' ]) {
    expect(found[key], key).toMatch(/^https?:\/\//);
  }
});
