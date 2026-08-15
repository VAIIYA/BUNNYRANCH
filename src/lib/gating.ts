import { Kind } from "../constants";
import { signEvent } from "./nostrAPI";
import { sendEvent } from "./notes";
import { logError } from "./logger";
import { NostrEvent } from "./nTools";
import { NostrRelaySignedEvent, PrimalNote } from "../types/primal";

export const GATE_TAG = 'bunnyranch-gate';

const keyCacheKey = (noteId: string) => `bunnyranch:key:${noteId}`;

export const getCachedGateKey = (noteId: string): string | undefined => {
  return localStorage.getItem(keyCacheKey(noteId)) || undefined;
};

const setCachedGateKey = (noteId: string, keyB64: string) => {
  localStorage.setItem(keyCacheKey(noteId), keyB64);
};

export const isGatedNote = (note: PrimalNote): boolean => {
  return note.tags.some(t => t[0] === GATE_TAG);
};

export const getGatePrice = (note: PrimalNote): number => {
  const tag = note.tags.find(t => t[0] === GATE_TAG);
  return tag ? parseInt(tag[1], 10) || 0 : 0;
};

export const isNoteUnlocked = (note: PrimalNote): boolean => {
  return !!getCachedGateKey(note.id);
};

// --- Symmetric content encryption (AES-GCM via WebCrypto) ---

const bufToB64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64ToBuf = (b64: string) => Uint8Array.from(atob(b64), c => c.charCodeAt(0));

export const encryptGatedContent = async (plaintext: string): Promise<{ ciphertext: string, keyB64: string }> => {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encoded = new TextEncoder().encode(plaintext);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  const rawKey = await crypto.subtle.exportKey('raw', key);

  const ciphertext = `${bufToB64(iv.buffer)}:${bufToB64(encrypted)}`;
  const keyB64 = bufToB64(rawKey);

  return { ciphertext, keyB64 };
};

export const decryptGatedContent = async (ciphertext: string, keyB64: string): Promise<string> => {
  const [ivB64, dataB64] = ciphertext.split(':');

  const key = await crypto.subtle.importKey('raw', b64ToBuf(keyB64), 'AES-GCM', false, ['decrypt']);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBuf(ivB64) },
    key,
    b64ToBuf(dataB64),
  );

  return new TextDecoder().decode(decrypted);
};

// --- NIP-98 authenticated fetch to our own API ---

const nip98Fetch = async (path: string, method: string, body?: any) => {
  const url = `${window.location.origin}${path}`;

  const authEvent = {
    kind: 27235,
    content: '',
    tags: [
      ['u', url],
      ['method', method.toUpperCase()],
    ],
    created_at: Math.floor(Date.now() / 1000),
  };

  const signed = await signEvent(authEvent as NostrEvent, { isRead: true });

  const authHeader = `Nostr ${btoa(JSON.stringify(signed))}`;

  return fetch(url, {
    method,
    headers: {
      'Authorization': authHeader,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
};

// --- Publishing a gated note ---

export const publishGatedNote = async (
  plaintext: string,
  priceSats: number,
  extraTags: string[][],
): Promise<{ success: boolean, note?: NostrRelaySignedEvent }> => {
  const { ciphertext, keyB64 } = await encryptGatedContent(plaintext);

  const tags = [
    ...extraTags,
    [GATE_TAG, String(priceSats)],
  ];

  const event = {
    content: ciphertext,
    kind: Kind.Text,
    tags,
    created_at: Math.floor(Date.now() / 1000),
  };

  return new Promise((resolve) => {
    sendEvent(event as NostrEvent, {
      success: (signed) => {
        if (signed) {
          setCachedGateKey(signed.id, keyB64);
          submitGatedKey(signed.id, priceSats, keyB64).catch(e => logError('Failed to submit gated key: ', e));
        }
        resolve({ success: true, note: signed });
      },
      fail: () => resolve({ success: false }),
    });
  });
};

// --- Backend key storage / unlock verification ---

export const submitGatedKey = async (noteId: string, priceSats: number, keyB64: string) => {
  const res = await nip98Fetch('/api/gate/publish', 'POST', { noteId, priceSats, keyB64 });
  return res.ok;
};

// Asks the backend if this fan has paid yet; returns the decryption key once it verifies
// a matching zap receipt on relays, or null if payment hasn't been seen yet.
export const requestUnlock = async (noteId: string): Promise<string | null> => {
  try {
    const res = await nip98Fetch('/api/gate/unlock', 'POST', { noteId });

    if (!res.ok) return null;

    const { keyB64 } = await res.json();

    if (keyB64) {
      setCachedGateKey(noteId, keyB64);
    }

    return keyB64 || null;
  } catch (e) {
    logError('Failed to request unlock: ', e);
    return null;
  }
};
