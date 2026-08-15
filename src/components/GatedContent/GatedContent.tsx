import { Component, createSignal, onCleanup, Show } from 'solid-js';
import { PrimalNote } from '../../types/primal';
import { accountStore } from '../../stores/accountStore';
import { zapNote } from '../../lib/zap';
import {
  decryptGatedContent,
  getCachedGateKey,
  getGatePrice,
  watchForGateGrant,
} from '../../lib/gating';
import ParsedNote from '../ParsedNote/ParsedNote';
import styles from './GatedContent.module.scss';

const GatedContent: Component<{ note: PrimalNote }> = (props) => {
  const [status, setStatus] = createSignal<'locked' | 'paying' | 'waiting' | 'unlocked' | 'error'>(
    getCachedGateKey(props.note.id) ? 'unlocked' : 'locked',
  );
  const [decrypted, setDecrypted] = createSignal<string>('');

  let stopWatching: (() => void) | undefined;

  const price = () => getGatePrice(props.note);

  const finishUnlock = async (keyB64: string) => {
    try {
      const plaintext = await decryptGatedContent(props.note.content, keyB64);
      setDecrypted(plaintext);
      setStatus('unlocked');
    } catch (e) {
      setStatus('error');
    }
  };

  onCleanup(() => stopWatching?.());

  const onUnlock = async () => {
    const cachedKey = getCachedGateKey(props.note.id);
    if (cachedKey) {
      await finishUnlock(cachedKey);
      return;
    }

    setStatus('paying');

    const success = await zapNote(
      props.note,
      accountStore.publicKey,
      price(),
      '',
      accountStore.activeRelays,
      accountStore.activeNWC,
    );

    if (!success) {
      setStatus('error');
      return;
    }

    setStatus('waiting');

    stopWatching = watchForGateGrant(
      props.note.id,
      accountStore.publicKey,
      accountStore.activeRelays,
      (keyB64) => finishUnlock(keyB64),
    );
  };

  return (
    <div class={styles.gatedContent}>
      <Show
        when={status() === 'unlocked'}
        fallback={
          <div class={styles.locked}>
            <div class={styles.blurLabel}>🔒 Paid content</div>
            <div class={styles.price}>{price()} sats to unlock</div>
            <Show when={status() === 'locked'}>
              <button class={styles.unlockButton} onClick={onUnlock}>
                Unlock for {price()} sats
              </button>
            </Show>
            <Show when={status() === 'paying'}>
              <div class={styles.statusLine}>Waiting for payment confirmation...</div>
            </Show>
            <Show when={status() === 'waiting'}>
              <div class={styles.statusLine}>Payment sent — waiting for creator to grant access...</div>
            </Show>
            <Show when={status() === 'error'}>
              <div class={styles.statusLine}>Something went wrong. <a href="#" onClick={onUnlock}>Try again</a></div>
            </Show>
          </div>
        }
      >
        <ParsedNote note={{ ...props.note, content: decrypted() } as PrimalNote} />
      </Show>
    </div>
  );
};

export default GatedContent;
