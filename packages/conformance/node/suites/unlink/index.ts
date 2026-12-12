import type { PlatformSuite } from '../../harness/platform';
import {
    acceptedStopsConnecting,
    nonceFresh,
    notFoundStaysLinked,
    secretsNeverLogged,
    signatureVerifies,
} from './checks';

/** Acting as the dashboard while the operator runs the engine's `unlink` (ADR 0028 c), checked with `verifyUnlink`. */
export const UNLINK_SUITE: PlatformSuite = {
    id: 'unlink',
    checks: [signatureVerifies, acceptedStopsConnecting, nonceFresh, notFoundStaysLinked, secretsNeverLogged],
};
