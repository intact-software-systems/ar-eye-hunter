// Discard the four surplus byte values so each of the six faces is equally likely.
export function rollDie(): number {
    const byte = new Uint8Array(1);
    do {
        crypto.getRandomValues(byte);
    }
    while (byte[0] >= 252);
    return 1 + byte[0] % 6;
}
