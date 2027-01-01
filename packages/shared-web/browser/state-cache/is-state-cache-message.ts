import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import { isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';

/** Whether the state cache keeps what the message carries, which it does from before the app's listeners are attached. */
export function isStateCacheMessage(message: ALMessage): boolean {
    return message.payload.typeId === AppTopics.groupStateEvent || isStateSnapshotTopic(message.payload.typeId);
}
