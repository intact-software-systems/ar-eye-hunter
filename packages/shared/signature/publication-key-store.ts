import type { Either } from '../resilience/Either.ts';
import type { SigningKeyPair } from './ecdsa-p256-signature.ts';

/** Where the pages of one session keep the session's one signing key pair, so each of them signs with it. */
export interface PublicationKeyStore {
    /** The session's pair, or null when no page of the session holds or stored one. */
    read(sessionId: string): Promise<SigningKeyPair | null>;
    /** Offers this page's new pair and answers the session's: the pair offered first, which may be another page's. */
    write(sessionId: string, keyPair: SigningKeyPair): Promise<SigningKeyPair>;
    /** The page left the session: it no longer shares the session's pair with the session's other pages. */
    stop(sessionId: string): void;
}

export type PublicationKeyStoreFailure = Readonly<{
    kind: 'storage-unavailable' | 'storage-failed';
    detail: string;
}>;

/** The browser storage that keeps a session's pair across its pages' reloads, and can fail. */
export interface DurablePublicationKeyStore {
    /** The pair stored for the session, or null when none is. */
    read(sessionId: string): Promise<Either<PublicationKeyStoreFailure, SigningKeyPair | null>>;
    /** Stores the pair unless the session already has one: the first pair stored stays the session's. */
    write(sessionId: string, keyPair: SigningKeyPair): Promise<Either<PublicationKeyStoreFailure, 'stored'>>;
}
