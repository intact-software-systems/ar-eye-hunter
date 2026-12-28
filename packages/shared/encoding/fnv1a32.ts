/** The 32-bit FNV-1a hash of a text's UTF-16 code units, unsigned. */
export function fnv1a32(text: string): number {
    let hash = 0x811c_9dc5;
    for (let index = 0; index < text.length; index += 1) {
        hash = Math.imul(hash ^ text.charCodeAt(index), 0x0100_0193);
    }
    return hash >>> 0;
}
