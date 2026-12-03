import type { PlatformSuite } from '../../harness/platform';
import { heartbeatStops, messageShown, restartStaysRemoved, tunnelStops } from './checks';

/** Acting as the dashboard of a removed project (ADR 0028 b): the engine stops connecting, for good, and says why. */
export const REMOVAL_SUITE: PlatformSuite = {
    id: 'removal',
    checks: [heartbeatStops, tunnelStops, restartStaysRemoved, messageShown],
};
