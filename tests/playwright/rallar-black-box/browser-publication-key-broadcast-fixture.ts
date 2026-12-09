import {
    createSigningKeyPair,
    importEcdsaP256PublicKey,
    signDetached,
    verifyDetached,
    type SigningKeyPair
} from '../../../packages/shared/signature/ecdsa-p256-signature.ts';

/** What the receiving page holds once a page of its origin posted it a session key pair over a `BroadcastChannel`. */
export interface ReceivedPublicationKeyPair {
    readonly keyId: string;
    readonly privateKeyType: KeyType;
    readonly privateKeyExtractable: boolean;
    readonly privateKeyUsages: readonly KeyUsage[];
    /** The receiver's signature over the probe bytes, made with the private key it received. */
    readonly signature: string;
}

const PROBE_BYTES = new TextEncoder().encode('publication key broadcast probe');

interface ProbeWindow {
    received?: Promise<SigningKeyPair>;
    announced?: SigningKeyPair;
}

const probeWindow = globalThis as ProbeWindow;

/** Starts listening before the other page posts, so the first pair posted on the channel is kept. */
export function listenForPublicationKeyPair(channelName: string): void {
    const channel = new BroadcastChannel(channelName);
    probeWindow.received = new Promise((resolve) => {
        channel.onmessage = (event: MessageEvent<SigningKeyPair>) => {
            channel.close();
            resolve(event.data);
        };
    });
}

/** Creates the page's non-extractable pair as production does and posts it, structured-cloned, to the other pages. */
export async function announcePublicationKeyPair(channelName: string): Promise<string> {
    const keyPair = (await createSigningKeyPair(crypto.subtle)).right;
    if (keyPair === undefined) {
        throw new Error('The page could not create a publication key pair.');
    }
    probeWindow.announced = keyPair;
    const channel = new BroadcastChannel(channelName);
    channel.postMessage(keyPair);
    channel.close();
    return keyPair.keyId;
}

/** The pair this page received, signing the probe bytes with its private key. */
export async function readReceivedPublicationKeyPair(): Promise<ReceivedPublicationKeyPair> {
    if (probeWindow.received === undefined) {
        throw new Error('The page is not listening for a publication key pair.');
    }
    const keyPair = await probeWindow.received;
    const signature = (await signDetached(crypto.subtle, keyPair.privateKey, PROBE_BYTES)).right;
    if (signature === undefined) {
        throw new Error('The received private key does not sign.');
    }
    return {
        keyId: keyPair.keyId,
        privateKeyType: keyPair.privateKey.type,
        privateKeyExtractable: keyPair.privateKey.extractable,
        privateKeyUsages: keyPair.privateKey.usages,
        signature
    };
}

/** Whether the announcing page's own public key verifies a signature over the probe bytes. */
export async function verifyWithAnnouncedPublicKey(signature: string): Promise<string | undefined> {
    const announced = probeWindow.announced;
    if (announced === undefined) {
        throw new Error('The page announced no publication key pair.');
    }
    const publicKey = (await importEcdsaP256PublicKey(crypto.subtle, announced.publicJwk)).right;
    if (publicKey === undefined) {
        return undefined;
    }
    return (await verifyDetached({ subtle: crypto.subtle, publicKey, bytes: PROBE_BYTES, signature })).right;
}
