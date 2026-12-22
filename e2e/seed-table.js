// Sets up the Lord's Supper prayer rule (LGC-175) in the browser-test database:
// seven made-up men, who leads prayer, two serve-together pairs and the away
// dates that leave the coming month with a Sunday short of prayer-leaders and a
// pair that can't be kept. Run as `node e2e/seed-table.js YYYY-MM` (the month to
// set up), and `node e2e/seed-table.js --clean` to put it all back, so the other
// specs see roles without the rule. Writes to the e2e database only, and is safe
// to run twice.
const { MongoClient } = require('mongodb');
const { e2eMongoUri } = require('./mongo-uri');

const NAMES = [ 'Arden', 'Brook', 'Clay', 'Dale', 'Ellis', 'Ford', 'Grove' ];
const NON_LEADERS = [ 'Arden', 'Brook' ];
const id = name => `e2e-table-${name.toLowerCase()}`;

async function main() {
  const month = process.argv[2];
  if (month === '--clean') {
    return clean();
  }
  if (!/^\d{4}-\d{2}$/.test(month || '')) {
    throw new Error('Give the month: node e2e/seed-table.js YYYY-MM');
  }
  const { sundaysOf } = await import('../packages/roster-logic/src/roster.js');
  const sundays = sundaysOf(month);
  const client = await MongoClient.connect(e2eMongoUri());
  try {
    const db = client.db();
    const docs = db.collection('aposDocs');
    // The unique indexes want a slug and a locale on every document.
    const upsert = (doc) => docs.replaceOne({ _id: doc._id }, {
      aposDocId: doc._id,
      slug: doc.slug || doc._id,
      aposLocale: 'en:published',
      aposMode: 'published',
      ...doc
    }, { upsert: true });
    for (const name of NAMES) {
      await upsert({
        _id: id(name),
        type: 'person',
        title: `${name} Table`,
        firstName: name,
        lastName: 'Table',
        dateOfBirth: '1975-03-03',
        status: 'member',
        email: `${name.toLowerCase()}.table@example.com`
      });
    }
    let group = await docs.findOne({
      type: 'group',
      title: 'Lord\'s Supper',
      groupType: 'serving'
    });
    const role = await docs.findOne({
      type: 'serving-role',
      roleKey: 'communion'
    });
    if (!group) {
      group = {
        _id: 'e2e-table-group',
        type: 'group',
        title: 'Lord\'s Supper',
        groupType: 'serving'
      };
    }
    await upsert({
      ...group,
      membersIds: NAMES.map(id),
      membersFields: Object.fromEntries(NAMES.filter(name => !NON_LEADERS.includes(name))
        .map(name => [ id(name), { leadsPrayer: true } ]))
    });
    await docs.updateOne({ _id: role._id }, {
      $set: {
        groupIds: [ group._id ],
        prayersPerSunday: 3,
        maxNonPrayerLeaders: 1
      }
    });
    // Arden, Clay, Dale and Ellis are the suggestion. Clay and Dale are away on the
    // first Sunday, and Grove is away all month.
    await docs.deleteMany({
      type: 'away-date',
      _id: /^e2e-table-/
    });
    const away = (name, from, to) => upsert({
      _id: `e2e-table-away-${name.toLowerCase()}`,
      type: 'away-date',
      title: `${from} to ${to}`,
      personIds: [ id(name) ],
      startDate: from,
      endDate: to
    });
    await away('Clay', sundays[0], sundays[0]);
    await away('Dale', sundays[0], sundays[0]);
    await away('Grove', `${month}-01`, sundays.at(-1));
    const pair = (key, title, names) => upsert({
      _id: `e2e-table-pair-${key}`,
      type: 'serve-together',
      title,
      peopleIds: names.map(id)
    });
    await pair('kept', 'Arden and Ellis', [ 'Arden', 'Ellis' ]);
    await pair('split', 'Dale and Grove', [ 'Dale', 'Grove' ]);
  } finally {
    await client.close();
  }
}

async function clean() {
  const client = await MongoClient.connect(e2eMongoUri());
  try {
    const docs = client.db().collection('aposDocs');
    await docs.deleteMany({ _id: /^e2e-table-/ });
    await docs.updateMany({
      type: 'serving-role',
      roleKey: 'communion'
    }, {
      $unset: {
        prayersPerSunday: '',
        maxNonPrayerLeaders: ''
      }
    });
    await docs.updateMany({
      type: 'group',
      title: 'Lord\'s Supper'
    }, {
      $set: {
        membersIds: [],
        membersFields: {}
      }
    });
  } finally {
    await client.close();
  }
}

main().catch(error => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
