/**
 * Logs `message` for each readiness of one LISTEN after its first: postgres.js calls a LISTEN's readiness
 * again each time it reopens the listener's lost session.
 */
export function createPostgresResubscriptionLog(message: string, channel: string): () => void {
    let subscriptions = 0;
    return () => {
        subscriptions += 1;
        if (subscriptions > 1) {
            console.warn(message, { channel, subscriptions });
        }
    };
}
