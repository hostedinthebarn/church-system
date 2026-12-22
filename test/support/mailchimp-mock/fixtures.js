// Made-up fixtures for the Mailchimp mock (LGC-181). Nothing here is real:
// the people, the list and the key are invented. Never paste church data in.
const MOCK_CREDENTIAL = 'mock-credential-0000-us0';
const MOCK_LIST_ID = 'mocklist01';

function fixtureLists() {
  return [ {
    id: MOCK_LIST_ID,
    name: 'Sample Congregation Updates',
    stats: { member_count: 3 },
    campaign_defaults: {
      from_name: 'Sample Church Office',
      from_email: 'office@example.com',
      subject: '',
      language: 'en'
    }
  } ];
}

function fixtureMembers() {
  return [
    {
      email_address: 'sam.sample@example.com',
      status: 'subscribed',
      merge_fields: {
        FNAME: 'Sam',
        LNAME: 'Sample'
      }
    },
    {
      email_address: 'casey.office@example.com',
      status: 'subscribed',
      merge_fields: {
        FNAME: 'Casey',
        LNAME: 'Office'
      }
    },
    {
      email_address: 'pat.unsub@example.com',
      status: 'unsubscribed',
      merge_fields: {
        FNAME: 'Pat',
        LNAME: 'Unsub'
      }
    }
  ];
}

module.exports = {
  MOCK_CREDENTIAL,
  MOCK_LIST_ID,
  fixtureLists,
  fixtureMembers
};
