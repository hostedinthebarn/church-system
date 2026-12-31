#!/usr/bin/env node
/* eslint-disable no-console */
// Round-trip time from this machine to the database (LGC-227, for LGC-147).
//
// Run it on the server that will host the site, against the database it will
// use (an Atlas Free cluster in a region near Dallas, say), to put a real
// number on "how far away is the database?". It reads the same connection
// string the app does and sends `ping` commands, which touch no data.
//
//   APOS_MONGODB_URI='mongodb+srv://...' node scripts/db-latency.js [count]
//
// count defaults to 50 (after one warm-up ping that opens the connection and
// the TLS session, which is not counted). It prints min, median, p95 and max in
// milliseconds. It never prints the connection string.

const { MongoClient } = require('mongodb');

function percentile(sorted, p) {
  if (!sorted.length) {
    return NaN;
  }
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)];
}

function summarize(samples) {
  const sorted = [ ...samples ].sort((a, b) => a - b);
  return {
    count: sorted.length,
    min: sorted[0],
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted[sorted.length - 1]
  };
}

async function measure(client, count) {
  const admin = client.db('admin');
  await admin.command({ ping: 1 });
  const samples = [];
  for (let i = 0; i < count; i++) {
    const start = process.hrtime.bigint();
    await admin.command({ ping: 1 });
    samples.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  return summarize(samples);
}

async function main() {
  const uri = process.env.APOS_MONGODB_URI;
  const count = Number.parseInt(process.argv[2] || '50', 10);
  if (!uri) {
    console.error('Set APOS_MONGODB_URI to the connection string to test.');
    process.exit(2);
  }
  if (!Number.isInteger(count) || count < 1) {
    console.error('count must be a whole number of 1 or more.');
    process.exit(2);
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const result = await measure(client, count);
    const fmt = n => n.toFixed(2);
    console.log(`pings: ${result.count}`);
    console.log(`min:    ${fmt(result.min)} ms`);
    console.log(`median: ${fmt(result.median)} ms`);
    console.log(`p95:    ${fmt(result.p95)} ms`);
    console.log(`max:    ${fmt(result.max)} ms`);
  } finally {
    await client.close();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(`Could not measure: ${error.message}`);
    process.exit(1);
  });
}

module.exports = {
  percentile,
  summarize
};
