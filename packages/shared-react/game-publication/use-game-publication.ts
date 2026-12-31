import {
    useEffect,
    useMemo,
    useState
} from 'react';

import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { isolatedAccountRequest, sendApiHttpRequest } from '@shared-web/browser/api/send-api-http-request.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { tryRunInIntervals } from '@shared/resilience/try-with-policy.ts';

interface GamePublicationRead<T> {
    readonly session: AuthSession;
    readonly baseUrl: string;
    readonly path: string;
    readonly onUnauthorized?: (rejected: AuthSession) => void;
    readonly decode: (value: ApiJsonValue) => T;
}

interface CurrentPublication<T> {
    readonly source: GamePublicationRead<T>;
    readonly value: T;
}

export function useGamePublication<T>(
    { session, baseUrl, path, decode, onUnauthorized }: GamePublicationRead<T>
): T | undefined {
    const source = useMemo(() => ({ session, baseUrl, path, decode, onUnauthorized }), [
        session,
        baseUrl,
        path,
        decode,
        onUnauthorized
    ]);
    const [current, publish] = useState<CurrentPublication<T>>();
    useEffect(() => {
        const lifetime = new AbortController();
        const { signal } = lifetime;
        let cycle: AbortController | undefined;
        function stop() {
            cycle?.abort();
            publish(undefined);
        }
        function start() {
            stop();
            if (document.hidden || !navigator.onLine) {
                return;
            }
            cycle = new AbortController();
            const active = cycle.signal;
            void tryRunInIntervals({
                signal: active,
                intervalMsecs: 1250,
                maxAttempts: 1,
                retryIntervalMsecs: 0,
                handler: () => readPublication(source, active, publish)
            }).catch(() => {
                if (!active.aborted) {
                    publish(undefined);
                }
            });
        }
        document.addEventListener('visibilitychange', start, { signal });
        window.addEventListener('pagehide', stop, { signal });
        window.addEventListener('offline', stop, { signal });
        window.addEventListener('pageshow', start, { signal });
        window.addEventListener('online', start, { signal });
        start();
        return () => {
            lifetime.abort();
            cycle?.abort();
        };
    }, [source]);
    return current?.source === source ? current.value : undefined;
}

async function readPublication<T>(
    source: GamePublicationRead<T>,
    active: AbortSignal,
    publish: (current: CurrentPublication<T> | undefined) => void
) {
    const signal = AbortSignal.any([active, AbortSignal.timeout(5000)]);
    try {
        const result = await sendApiHttpRequest<undefined, ApiJsonValue>({
            baseUrl: source.baseUrl,
            path: source.path,
            method: 'GET',
            body: undefined,
            isolated: isolatedAccountRequest,
            options: { authSession: source.session, signal }
        });
        signal.throwIfAborted();
        publish({ source, value: source.decode(result) });
    }
    catch (error) {
        if (active.aborted) {
            return;
        }
        publish(undefined);
        if (error instanceof ApiHttpError && error.status === 401) {
            source.onUnauthorized?.(source.session);
        }
    }
}
