import { verifyEvent, type Event } from 'nostr-tools';
import type { VercelRequest } from '@vercel/node';

const MAX_CLOCK_DRIFT_SECONDS = 60;

// Verifies a NIP-98 (kind 27235) HTTP Auth header and returns the authenticated pubkey.
export const verifyNip98 = (req: VercelRequest, url: string, method: string): string | null => {
  const header = req.headers['authorization'];
  if (!header || Array.isArray(header) || !header.startsWith('Nostr ')) return null;

  let event: Event;

  try {
    const json = Buffer.from(header.slice('Nostr '.length), 'base64').toString('utf-8');
    event = JSON.parse(json);
  } catch {
    return null;
  }

  if (event.kind !== 27235) return null;
  if (!verifyEvent(event)) return null;

  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - event.created_at) > MAX_CLOCK_DRIFT_SECONDS) return null;

  const uTag = event.tags.find(t => t[0] === 'u');
  const methodTag = event.tags.find(t => t[0] === 'method');

  if (!uTag || uTag[1] !== url) return null;
  if (!methodTag || methodTag[1].toUpperCase() !== method.toUpperCase()) return null;

  return event.pubkey;
};
