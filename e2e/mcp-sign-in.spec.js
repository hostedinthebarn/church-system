// Claude finds out how to sign in from these two public addresses. Apostrophe
// 4.35 started answering 404 on the second one, and nothing noticed: the page
// checks passed while Claude could no longer be connected to the site.
const { test, expect } = require('@playwright/test');

test('Claude can find the sign-in addresses', async ({ request }) => {
  const resource = await request.get('/.well-known/oauth-protected-resource');
  expect(resource.status()).toBe(200);
  expect((await resource.json()).authorization_servers).toHaveLength(1);

  const server = await request.get('/.well-known/oauth-authorization-server');
  expect(server.status()).toBe(200);
  const found = await server.json();
  for (const key of ['issuer', 'authorization_endpoint', 'token_endpoint']) {
    expect(found[key], key).toMatch(/^https?:\/\//);
  }
});
