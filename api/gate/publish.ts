import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getDb } from '../_db';
import { verifyNip98 } from '../_nip98';

const requestUrl = (req: VercelRequest) => {
  const proto = (req.headers['x-forwarded-proto'] as string) || 'https';
  const host = req.headers['host'];
  return `${proto}://${host}${req.url}`;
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

  const { noteId, priceSats, keyB64 } = req.body || {};

  if (!noteId || !priceSats || !keyB64) {
    res.status(400).json({ error: 'missing_fields' });
    return;
  }

  const db = await getDb();

  const existing = await db.execute({
    sql: 'SELECT creator_pubkey FROM gated_posts WHERE note_id = ?',
    args: [noteId],
  });

  if (existing.rows.length > 0 && existing.rows[0].creator_pubkey !== pubkey) {
    res.status(403).json({ error: 'note_owned_by_another_creator' });
    return;
  }

  await db.execute({
    sql: `INSERT INTO gated_posts (note_id, creator_pubkey, price_sats, key_b64, created_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(note_id) DO UPDATE SET price_sats = excluded.price_sats, key_b64 = excluded.key_b64`,
    args: [noteId, pubkey, priceSats, keyB64, Math.floor(Date.now() / 1000)],
  });

  res.status(200).json({ success: true });
}
