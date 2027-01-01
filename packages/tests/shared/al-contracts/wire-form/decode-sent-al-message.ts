import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessageValue } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { parseALWireText } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';

/** The message a carrier's frame holds, in whichever form the carrier wrote it. Throws when the frame holds none. */
export function decodeSentALMessage(frame: string): ALMessage {
    return decodePersistedALMessageValue(parseALWireText(frame));
}
