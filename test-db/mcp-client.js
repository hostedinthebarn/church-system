// A real MCP client for the tests of the church's tools (LGC-208): connects to the
// running app's MCP route, as a person who "signed in" or as a key, and calls
// tools. The OAuth token check is the only thing stubbed (a token is the name of
// a user in `users`); the cap, the tools and the audit are the real code.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');

function stubOauth(apos, users) {
  apos.modules['@apostrophecms/oauth'].verifyAccessToken = async token => {
    const user = users[token];
    return user && {
      user,
      connectionId: `test:${token}`,
      clientId: 'test',
      clientName: 'Test client',
      clientHost: null,
      redirectTo: null,
      scope: 'content'
    };
  };
}

// `clients` is the caller's list, closed at the end of the file.
async function connect(apos, token, clients = []) {
  const port = apos.modules['@apostrophecms/express'].server.address().port;
  const client = new Client({
    name: 'test',
    version: '1'
  });
  await client.connect(new StreamableHTTPClientTransport(
    new URL(`http://[::1]:${port}/api/v1/@apostrophecms/mcp`),
    { requestInit: { headers: { Authorization: `Bearer ${token}` } } }
  ));
  clients.push(client);
  return client;
}

// -> { error, text, json }: `json` is the text read as JSON when it is.
async function call(client, name, args = {}) {
  let result;
  try {
    const answer = await client.callTool({
      name,
      arguments: args
    });
    result = {
      error: Boolean(answer.isError),
      text: answer.content.map(part => part.text).join('\n')
    };
  } catch (error) {
    result = {
      error: true,
      text: error.message
    };
  }
  try {
    result.json = JSON.parse(result.text);
  } catch {
    result.json = null;
  }
  return result;
}

async function closeAll(clients) {
  await Promise.all(clients.map(client => client.close().catch(() => null)));
}

module.exports = {
  stubOauth,
  connect,
  call,
  closeAll
};
