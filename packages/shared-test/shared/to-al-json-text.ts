import { parseALWireText, SLIM_FORM_MARKER } from '@shared/al-contracts/wire-form/parse-al-wire-text.ts';

/**
 * The text of a carrier's frame, for a reader that looks for JSON in it: the slim form of a message as the JSON text of the
 * same message, and every other text, or a slim one that cannot be read, as it is. The fields of a slim message may stand in
 * another order than its sender wrote them, so match one field at a time.
 */
export function toALJsonText(text: string): string {
    if (!text.startsWith(SLIM_FORM_MARKER)) {
        return text;
    }
    try {
        return JSON.stringify(parseALWireText(text));
    }
    catch {
        return text;
    }
}
