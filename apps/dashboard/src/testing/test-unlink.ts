import {
    buildUnlinkRequest,
    createCryptoRandom,
    newUnlinkNonce,
    signUnlink,
    Timestamp,
    UNLINK_SIGNATURE_HEADER,
    utf8Encode,
    type Bytes,
    type EngineId,
    type Signer,
    type UnlinkNonce,
} from '@ptbk/protocol';

import type { TestEngine } from './test-engine';

const PROTOCOL_RANDOM = createCryptoRandom();

export interface SignedUnlink {
    readonly body: Bytes;
    readonly signature: string;
    readonly headers: Readonly<Record<string, string>>;
    readonly nonce: UnlinkNonce;
}

/**
 * `ptbk unlink`'s request as the engine sends it, signed for `origin` at `atMs`. `json` replaces the body with any
 * JSON (signed all the same), `signer` signs with another key.
 */
export async function signedUnlink(
    engine: TestEngine,
    origin: string,
    atMs: number,
    options: {
        readonly engineId?: EngineId;
        readonly nonce?: UnlinkNonce;
        readonly json?: unknown;
        readonly signer?: Signer;
    } = {},
): Promise<SignedUnlink> {
    const nonce = options.nonce ?? newUnlinkNonce(PROTOCOL_RANDOM);
    const body =
        options.json === undefined
            ? buildUnlinkRequest({
                  engineId: options.engineId ?? engine.engineId,
                  ts: Timestamp.parse(new Date(atMs).toISOString()),
                  nonce,
              })
            : utf8Encode(JSON.stringify(options.json));
    const signature = await signUnlink(options.signer ?? engine.signer, origin, body);
    return { body, signature, headers: { [UNLINK_SIGNATURE_HEADER]: signature }, nonce };
}
