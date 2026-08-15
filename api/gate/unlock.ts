import type { VercelRequest, VercelResponse } from '@vercel/node';
import { SimplePool } from 'nostr-tools';
import { getDb } from '../_db';
import { verifyNip98 } from '../_nip98';

const DEFAULT_RELAYS = [
  'wss://relay.primal.net',
  'wss://relay.damus.io',
  'wss://nos.lol',
];

const requestUrl = (req: VercelRequest) => {
  const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
  const host = req.headers['host'];
  return `${proto}://${host}${req.url}`;
};

const findQualifyingReceipt = (
  noteId: string,
  fanPubkey: string,
  priceSats: number,
  relays: string[],
): Promise<boolean> => {
  return new Promise((resolve) => {
    const pool = new SimplePool();
    let found = false;

    const finish = (result: boolean) => {
      if (found) return;
      found = true;
      sub.close();
      pool.close(relays);
      resolve(result);
    };

    const timeout = setTimeout(() => finish(false), 8000);

    const sub = pool.subscribe(
      relays,
      { kinds: [9735], '#e': [noteId] },
      {
        onevent: (receipt) => {
          try {
            const descriptionTag = receipt.tags.find(t => t[0] === 'description');
            if (!descriptionTag) return;

            const zapRequest = JSON.parse(descriptionTag[1]);
            if (zapRequest.pubkey !== fanPubkey) return;

            const amountTag = (zapRequest.tags || []).find((t: string[]) => t[0] === 'amount');
            const amountMsat = amountTag ? parseInt(amountTag[1], 10) : 0;

            if (amountMsat >= priceSats * 1000) {
              clearTimeout(timeout);
              finish(true);
            }
          } catch {
            // ignore malformed receipts
          }
        },
        oneose: () => {
          clearTimeout(timeout);
          finish(false);
        },
      },
    );
  });
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'method_not_allowed' });
    return;
  }

  const pubkey = verifyNip98(req, requestUrl(req), req.method);
  if (!pubkey) {
    res.status(401).json({ error: 'unauthorized' });
    return;
  }

  const { noteId } = req.body || {};
  if (!noteId) {
    res.status(400).json({ error: 'missing_fields' });
    return;
  }

  const db = await getDb();

  const post = await db.execute({
    sql: 'SELECT price_sats, key_b64 FROM gated_posts WHERE note_id = ?',
    args: [noteId],
  });

  if (post.rows.length === 0) {
    res.status(404).json({ error: 'not_gated' });
    return;
  }

  const { price_sats: priceSats, key_b64: keyB64 } = post.rows[0] as unknown as { price_sats: number, key_b64: string };

  const cached = await db.execute({
    sql: 'SELECT 1 FROM unlocks WHERE note_id = ? AND fan_pubkey = ?',
    args: [noteId, pubkey],
  });

  if (cached.rows.length > 0) {
    res.status(200).json({ keyB64 });
    return;
  }

  const paid = await findQualifyingReceipt(noteId, pubkey, priceSats, DEFAULT_RELAYS);

  if (!paid) {
    res.status(402).json({ error: 'not_paid_yet' });
    return;
  }

  await db.execute({
    sql: 'INSERT OR IGNORE INTO unlocks (note_id, fan_pubkey, created_at) VALUES (?, ?, ?)',
    args: [noteId, pubkey, Math.floor(Date.now() / 1000)],
  });

  res.status(200).json({ keyB64 });
}
