import { describe, expect, it } from 'vitest';

import type { OrgId } from '../ids';
import type { StoredMeterDay } from '../metering/metering-store';
import { usageDaySchema } from '../usage/usage-day';
import { latestReadings, suddenDrop, summarizeMeterDays, type MeterSummaryRow } from './organization-directory';

const ORG = 'aaaaaaaaaaaaaaaaaaaaaaaaaa' as OrgId;
const DAY = usageDaySchema.parse('2027-01-15');
const DAY_BEFORE = usageDaySchema.parse('2027-01-14');
const EARLIER = usageDaySchema.parse('2027-01-12');

function stored(overrides: Partial<StoredMeterDay>): StoredMeterDay {
    return {
        day: DAY,
        orgId: ORG,
        scope: 'org',
        scopeId: ORG,
        meter: 'agents',
        value: 0,
        unreported: 0,
        peak: 0,
        ...overrides,
    };
}

function summary(overrides: Partial<MeterSummaryRow>): MeterSummaryRow {
    return { orgId: ORG, day: DAY, meter: 'agents', scope: 'org', value: 0, unreported: 0, peak: 0, ...overrides };
}

describe('summarizeMeterDays', () => {
    it('keeps organization rows, takes the highest project and sums its unreported, and drops teams', () => {
        expect(
            summarizeMeterDays([
                stored({ value: 7, peak: 9, unreported: 1 }),
                stored({ scope: 'project', scopeId: 'p1', value: 4, peak: 6 }),
                stored({ scope: 'project', scopeId: 'p2', value: 5, peak: 5, unreported: 1 }),
                stored({ scope: 'project', scopeId: 'p3', value: 0, peak: 0, unreported: 1 }),
                stored({ scope: 'team', scopeId: 't1', value: 7, peak: 9 }),
                stored({ scope: 'project', scopeId: 'p1', meter: 'members', value: 2, peak: 2 }),
            ]),
        ).toEqual([
            summary({ value: 7, peak: 9, unreported: 1 }),
            summary({ scope: 'project', value: 5, peak: 6, unreported: 2 }),
            summary({ scope: 'project', meter: 'members', value: 2, peak: 2 }),
        ]);
    });
});

describe('suddenDrop', () => {
    it('flags a fall of at least five that is more than half of the recent peak', () => {
        expect(suddenDrop({ value: 4, peak: 4 }, { peak: 10 })).toEqual({ from: 10, to: 4 });
        expect(suddenDrop({ value: 0, peak: 5 }, undefined)).toEqual({ from: 5, to: 0 });
    });

    it('flags a fall within the latest day itself', () => {
        expect(suddenDrop({ value: 2, peak: 20 }, { peak: 3 })).toEqual({ from: 20, to: 2 });
    });

    it('ignores a fall of fewer than five, exactly half, a small share and a rise', () => {
        expect(suddenDrop({ value: 0, peak: 4 }, { peak: 4 })).toBeNull();
        expect(suddenDrop({ value: 5, peak: 5 }, { peak: 10 })).toBeNull();
        expect(suddenDrop({ value: 90, peak: 90 }, { peak: 100 })).toBeNull();
        expect(suddenDrop({ value: 12, peak: 12 }, { peak: 3 })).toBeNull();
    });
});

describe('latestReadings', () => {
    it('reads each meter’s latest current day with its highest project and the day before', () => {
        const before = summary({ day: DAY_BEFORE, value: 10, peak: 10 });
        const latest = summary({ value: 4, peak: 6 });
        const project = summary({ scope: 'project', value: 3, peak: 3 });
        const readings = latestReadings(
            [
                latest,
                before,
                project,
                summary({ scope: 'project', day: DAY_BEFORE, value: 9 }),
                summary({ meter: 'members', day: DAY_BEFORE, value: 2 }),
            ],
            DAY_BEFORE,
        );
        expect(readings.get('agents')).toEqual({ day: DAY, org: latest, project, previousDay: before });
        expect(readings.get('members')).toEqual({
            day: DAY_BEFORE,
            org: summary({ meter: 'members', day: DAY_BEFORE, value: 2 }),
            project: undefined,
            previousDay: undefined,
        });
        expect(readings.has('projects')).toBe(false);
    });

    it('ignores rows older than the current window, and a day before that is not the previous day', () => {
        const readings = latestReadings(
            [summary({ day: EARLIER, value: 50, peak: 50 }), summary({ meter: 'people', day: EARLIER })],
            DAY_BEFORE,
        );
        expect(readings.size).toBe(0);
        const gap = latestReadings([summary({ day: EARLIER, value: 50 }), summary({ value: 1 })], EARLIER);
        expect(gap.get('agents')?.previousDay).toBeUndefined();
    });
});
