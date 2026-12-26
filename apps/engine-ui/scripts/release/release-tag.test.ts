import { describe, expect, it } from 'vitest';

import { parseReleaseTag } from './release-tag.ts';

describe('parseReleaseTag', () => {
    it('accepts exactly ui-v<package version> as a release', () => {
        expect(parseReleaseTag('ui-v0.1.0', '0.1.0')).toEqual({ kind: 'release', tag: 'ui-v0.1.0', version: '0.1.0' });
        expect(parseReleaseTag('ui-v1.2.3-rc.1', '1.2.3-rc.1')).toMatchObject({ kind: 'release' });
    });

    it.each([
        ['0.2.10', '0.2.11-staging.1'],
        ['1.23.99', '1.23.100-staging.999999999'],
        ['0.0.9007199254740992', '0.0.9007199254740993-staging.42'],
    ])('accepts the next patch staging tag for %s', (base, version) => {
        const tag = `ui-v${version}`;
        expect(parseReleaseTag(tag, base)).toEqual({ kind: 'release', tag, version });
    });

    it.each([
        'ui-v0.1.0-staging.1',
        'ui-v0.1.2-staging.1',
        'ui-v0.2.1-staging.1',
        'ui-v1.1.1-staging.1',
        'ui-v0.1.01-staging.1',
        'ui-v0.1.1-staging.0',
        'ui-v0.1.1-staging.01',
        'ui-v0.1.1-staging.1000000000',
        'ui-v0.1.1-staging.1.2',
        'ui-v0.1.1-staging.1+build',
        'ui-v0.1.1-rc.1',
        'v0.1.1-staging.1',
    ])('refuses an invalid staging tag %s', (tag) => {
        expect(parseReleaseTag(tag, '0.1.0').kind).toBe('invalid');
    });

    it.each(['0.1.0-beta.1', '0.1.0+build', '0.1.00'])('refuses staging from a non-plain base %s', (base) => {
        expect(parseReleaseTag('ui-v0.1.1-staging.1', base).kind).toBe('invalid');
    });

    it('refuses staging tags longer than the release entry permits', () => {
        const major = '1'.repeat(120);
        expect(parseReleaseTag(`ui-v${major}.0.1-staging.1`, `${major}.0.0`).kind).toBe('invalid');
    });

    it('accepts ui-v0.0.0-dryrun.<n> as a dry run whatever the package version', () => {
        expect(parseReleaseTag('ui-v0.0.0-dryrun.1', '0.1.0')).toEqual({
            kind: 'dry-run',
            tag: 'ui-v0.0.0-dryrun.1',
            version: '0.0.0-dryrun.1',
        });
        expect(parseReleaseTag('ui-v0.0.0-dryrun.42', '3.0.0')).toMatchObject({ version: '0.0.0-dryrun.42' });
    });

    it.each([
        ['another version', 'ui-v0.2.0'],
        ['no prefix', 'v0.1.0'],
        ['a branch-like suffix', 'ui-v0.1.0-x'],
        ['dry run 0', 'ui-v0.0.0-dryrun.0'],
        ['a dry run with a leading zero', 'ui-v0.0.0-dryrun.01'],
        ['a dry run of another version', 'ui-v0.1.0-dryrun.1'],
        ['a dry run with a suffix', 'ui-v0.0.0-dryrun.1.2'],
        ['an empty tag', ''],
    ])('refuses %s', (_case, tag) => {
        expect(parseReleaseTag(tag, '0.1.0').kind).toBe('invalid');
    });

    it('refuses a package version that is not semver or is the reserved dry-run version', () => {
        expect(JSON.stringify(parseReleaseTag('ui-v1', '1'))).toMatch(/"invalid".*semver/);
        expect(JSON.stringify(parseReleaseTag('ui-v0.0.0-dryrun.x', '0.0.0-dryrun.x'))).toMatch(/"invalid".*reserved/);
    });
});
