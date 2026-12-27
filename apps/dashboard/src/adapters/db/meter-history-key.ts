import { meterIdSchema, type MeterId } from '../../shared/metering';

/** Old `agents` rows hold total inventory. Keep them intact and outside the licensed history. */
export const LEGACY_AGENT_HISTORY_KEY = 'agents';

export function storedMeterId(meter: MeterId): string {
    return meter === 'agents' ? 'specialists' : meter;
}

export function readMeterId(meter: string): MeterId {
    return meterIdSchema.parse(meter === 'specialists' ? 'agents' : meter);
}
