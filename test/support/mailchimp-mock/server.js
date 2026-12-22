// Runs the mock as a service for the local Docker copy (dev/compose.yml):
//   node test/support/mailchimp-mock/server.js
// MAILCHIMP_MOCK_PORT (default 8025), MAILCHIMP_CREDENTIAL (default: fixture key).
const { createMailchimpMock, MOCK_CREDENTIAL } = require('./index');

// The mock accepts whichever made-up key the app is given (dev/compose.yml).
const accepted = process.env.MAILCHIMP_CREDENTIAL || MOCK_CREDENTIAL;
const mock = createMailchimpMock({ credential: accepted });

mock.listen(Number(process.env.MAILCHIMP_MOCK_PORT) || 8025, '0.0.0.0').then(base => {
  // eslint-disable-next-line no-console
  console.log(`Mailchimp mock listening: ${base}`);
});
