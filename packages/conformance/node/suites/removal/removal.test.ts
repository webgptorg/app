import { describe, expect, it } from 'vitest';

import type { EngineCommand } from '../../harness/engine-process';
import { REMOVAL_SUITE, UNLINK_SUITE } from '../../index';
import { fakeEngineCommand, mockEngineCommand, unlinkCommandOf } from '../../testing/engines';
import { notPassing, run } from '../../testing/self-test';

const SUITES = [REMOVAL_SUITE, UNLINK_SUITE];

function runWithUnlink(command: EngineCommand, ids?: readonly string[]) {
    return run(command, ids, {}, undefined, SUITES, unlinkCommandOf(command));
}

describe('the removal and unlink suites', () => {
    it('pass against the mock engine', async () => {
        expect(notPassing(await runWithUnlink(mockEngineCommand()))).toEqual({});
    }, 300_000);

    it('pass against the self-test engine, which opens no tunnel', async () => {
        expect(notPassing(await runWithUnlink(fakeEngineCommand()))).toEqual({
            'removal.tunnel.stops': expect.stringMatching(/^skip: no-tunnel/) as unknown,
        });
    }, 300_000);

    it('skip the unlink checks without an unlink command', async () => {
        const results = await run(fakeEngineCommand(), undefined, {}, undefined, [UNLINK_SUITE]);
        expect(Object.values(notPassing(results))).toEqual(
            UNLINK_SUITE.checks.map(() => 'skip: no-unlink-command: give --engine-unlink-cmd'),
        );
    });

    // Each defect breaks one rule; every check must fail for the defect it exists to catch.
    it.each([
        [['ignore-removed'], 'removal.heartbeat.stops', 'heartbeats within'],
        [['forget-removal'], 'removal.restart.stays-removed', 'after the restart the engine sent'],
        [['silent-removal'], 'removal.message.shown', 'did not say "removed"'],
        [
            ['unlink-heartbeat-context'],
            'unlink.signature.verifies',
            "does not verify over signingInput('ptbk-unlink-v1'",
        ],
        [['unlink-wrong-origin'], 'unlink.signature.verifies', 'does not verify'],
        [['unlink-reused-nonce'], 'unlink.nonce.fresh', 'both attempts carried the same nonce'],
        [['ignore-removed'], 'unlink.accepted.stops-connecting', 'heartbeats within'],
        [['unlink-ignores-404'], 'unlink.not-found.stays-linked', 'exited with 0'],
        [['unlink-ignores-404'], 'unlink.not-found.stays-linked', 'did not keep beating after the 404'],
        [['unlink-silent-404'], 'unlink.not-found.stays-linked', 'did not say that the project must be removed'],
        [['unlink-exit-1'], 'unlink.signature.verifies', 'after a 200 the command exited with 1'],
        [['unlink-short-nonce'], 'unlink.signature.verifies', 'not a strict UnlinkRequest'],
        [['unlink-short-nonce'], 'unlink.nonce.fresh', 'an attempt carried no valid nonce'],
        [['unlink-no-request'], 'unlink.signature.verifies', 'sent no request'],
        [['unlink-no-request'], 'unlink.accepted.stops-connecting', 'sent no request'],
        [['unlink-no-request'], 'unlink.nonce.fresh', 'sent no request'],
        [['unlink-no-request'], 'unlink.not-found.stays-linked', 'sent no request'],
        [['unlink-no-request'], 'unlink.secrets.never-logged', 'sent no request'],
        [['unlink-log-secrets'], 'unlink.secrets.never-logged', 'the output contains the signature'],
    ] as const)('%j fails %s', async (defects, id, expected) => {
        const [result] = await runWithUnlink(fakeEngineCommand(...defects), [id]);
        expect(result?.outcome.kind === 'fail' ? result.outcome.detail : result?.outcome).toContain(expected);
    });
});
