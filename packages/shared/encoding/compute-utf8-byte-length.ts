const UTF8_ENCODER = new TextEncoder();

/** The bytes `TextEncoder` writes for `text`: a lone surrogate counts as the three bytes of the U+FFFD it becomes. */
export function computeUtf8ByteLength(text: string): number {
    return UTF8_ENCODER.encode(text).byteLength;
}

/** Whether `text` takes more than `maxBytes` in UTF-8, which needs one to three bytes for each UTF-16 code unit. */
export function exceedsUtf8ByteLength(text: string, maxBytes: number): boolean {
    if (text.length > maxBytes) {
        return true;
    }
    return text.length * 3 > maxBytes && computeUtf8ByteLength(text) > maxBytes;
}
