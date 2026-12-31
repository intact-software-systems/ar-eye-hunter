/** The trial's own payload key. The envelope holds the payload as text, so its quotes are escaped. */
const MESSAGE_KEY = /\bkey\\*":\\*"(p\d+-\d+)/;

/** The trial's own name of the message that `text` is a copy of, the same in every way and run; undefined: it is none. */
export function toMessageKey(text: string): string | undefined {
    return MESSAGE_KEY.exec(text)?.[1];
}
