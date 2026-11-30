/** The widest fixed list a room send may name: 256 session ids, each as long as a UUID. */
export const WIDEST_FIXED_LIST: readonly string[] = Array.from(
    { length: 256 },
    (_, index) => `session-${String(index).padStart(28, '0')}`
);
