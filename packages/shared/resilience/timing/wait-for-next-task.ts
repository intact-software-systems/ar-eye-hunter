/**
 * Resolves in a task of its own, after the current task and its microtasks have ended. It posts a message rather than
 * arming a timer, because a hidden page holds a timer back for up to a second.
 */
export async function waitForNextTask(): Promise<void> {
    const { port1, port2 } = new MessageChannel();
    await new Promise<void>((resolve) => {
        port1.onmessage = () => resolve();
        port2.postMessage(undefined);
    });
    port1.close();
}
