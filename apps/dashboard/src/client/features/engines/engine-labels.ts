import type { StatusTone } from '@ptbk/ui';

import { m } from '../../../paraglide/messages';
import type { EngineView, HeartbeatView } from '../../../shared/api/routes';

/** Every status in words, so colour is never the only carrier (D-06 brief, accessibility). */
export function engineStatusLabel(engine: Pick<EngineView, 'status' | 'suspendedBy'>): string {
    switch (engine.status) {
        case 'online':
            return m.engines_status_online();
        case 'offline':
            return m.engines_status_offline();
        case 'never-seen':
            return m.engines_status_never_seen();
        case 'owner-pending':
            return m.engines_status_owner_pending();
        case 'setup-pending':
            return m.engines_status_setup_pending();
        case 'unknown':
            return m.engines_status_unknown();
        case 'suspended':
            return engine.suspendedBy === 'owner' ? m.engines_status_removed() : m.engines_status_suspended();
    }
}

/** A removed project is the owner's own choice and final, so it reads as settled rather than as an alarm. */
export function engineStatusTone(engine: Pick<EngineView, 'status' | 'suspendedBy'>): StatusTone {
    switch (engine.status) {
        case 'online':
            return 'success';
        case 'offline':
            return 'warning';
        case 'suspended':
            return engine.suspendedBy === 'owner' ? 'neutral' : 'danger';
        case 'never-seen':
        case 'owner-pending':
        case 'setup-pending':
            return 'waiting';
        case 'unknown':
            return 'neutral';
    }
}

export function updateStateLabel(update: HeartbeatView['update']): string {
    switch (update) {
        case 'none':
            return m.engines_update_none();
        case 'available':
            return m.engines_update_available();
        case 'pending':
            return m.engines_update_pending();
        case 'installing':
            return m.engines_update_installing();
    }
}

export function setupStateLabel(setup: NonNullable<HeartbeatView['setup']>): string {
    switch (setup) {
        case 'pending':
            return m.engines_setup_pending();
        case 'done':
            return m.engines_setup_done();
    }
}

export function cpuLoadLabel(load: HeartbeatView['cpuLoad']): string {
    switch (load) {
        case 'low':
            return m.engines_cpu_low();
        case 'medium':
            return m.engines_cpu_medium();
        case 'high':
            return m.engines_cpu_high();
    }
}

export function modeLabel(mode: EngineView['mode']): string {
    switch (mode) {
        case 'tunnel':
            return m.engine_mode_tunnel();
        case 'direct':
            return m.engine_mode_direct();
    }
}

/** "1 d 2 h", "3 h 25 min": the two largest units, as engine-ui shows durations. */
