import { onTestFinished, vi } from 'vitest';

/** What the running test logs as an error from now on, by its first argument; none of it is printed. */
export function captureConsoleErrors(): readonly unknown[] {
    const logged: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((first) => {
        logged.push(first);
    });
    onTestFinished(() => spy.mockRestore());
    return logged;
}
