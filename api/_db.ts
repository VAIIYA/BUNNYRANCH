import { createClient } from '@libsql/client';

const client = createClient({
  url: process.env.TURSO_DATABASE_URL as string,
  authToken: process.env.TURSO_AUTH_TOKEN as string,
});

let initialized = false;

export const getDb = async () => {
  if (!initialized) {
    await client.batch([
      `CREATE TABLE IF NOT EXISTS gated_posts (
        note_id TEXT PRIMARY KEY,
        creator_pubkey TEXT NOT NULL,
        price_sats INTEGER NOT NULL,
        key_b64 TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS unlocks (
        note_id TEXT NOT NULL,
        fan_pubkey TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (note_id, fan_pubkey)
      )`,
    ], 'write');

    initialized = true;
  }

  return client;
};
