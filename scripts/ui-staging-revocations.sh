#!/usr/bin/env bash
# Run from the repository root after bun install --frozen-lockfile. CHECK_ONLY=true exercises
# signing and authenticated reads without updating R2, even if a renewal is due.
set +x
set -euo pipefail
umask 077

fail() { printf '%s\n' "$1" >&2; exit 1; }
case ${CHECK_ONLY-false} in
    true | false) ;;
    *) fail 'CHECK_ONLY must be true or false.' ;;
esac
# Restrict where signed material and bucket credentials can go, including on misconfiguration.
[[ ${R2_ENDPOINT:-} == https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com &&
   ${R2_BUCKET:-} == ptbk-ui-releases-staging ]] || fail 'Expected the staging UI bucket.'
credential='^[a-zA-Z0-9+/=_-]{1,256}$'
[[ ${R2_ACCESS_KEY_ID:-} =~ $credential && ${R2_SECRET_ACCESS_KEY:-} =~ $credential &&
   ${UI_RELEASE_KEY:-} =~ ^[a-zA-Z0-9_-]{43}$ ]] || fail 'Missing or invalid staging credentials.'
export -n R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY UI_RELEASE_KEY
url="$R2_ENDPOINT/$R2_BUCKET/release-log/revocations.json"
# Pass the R2 credentials only on stdin. Ignore any .curlrc and never follow redirects.
r2() {
    printf 'user = "%s:%s"\n' "$R2_ACCESS_KEY_ID" "$R2_SECRET_ACCESS_KEY" |
        curl --disable --config - --silent --show-error --max-time 90 --max-filesize 8388608 \
            --aws-sigv4 aws:amz:auto:s3 "$@" "$url"
}

cd apps/engine-ui
next=release/revocations.json
[[ ! -e $next && ! -L $next ]] || fail 'Use a clean checkout without a local revocations.json.'
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
previous="$work/previous.json"
response=$(r2 --output "$previous" --write-out '%{http_code}:%header{etag}')
etag_pattern='^200:("[a-fA-F0-9]{32}(-[0-9]+)?")$'
[[ $response =~ $etag_pattern ]] || fail 'Could not read the existing staging list with a strong ETag.'
etag=${BASH_REMATCH[1]}

# Verify the existing list even on days when it is too early to re-sign it.
check_list() {
    node --import tsx --input-type=module - "$@" <<'JS'
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { readRevocationList } from './scripts/release/revocation-list.ts';
import { readTrustPolicy } from './scripts/release/trust-policy.ts';
const policy = await readTrustPolicy('release/trust-policy.staging.json');
if (policy.profile !== 'staging') throw new Error('Expected the staging policy');
async function verified(file, trust) {
    const envelope = JSON.parse(readFileSync(file, 'utf8'));
    const list = await readRevocationList(envelope, trust);
    if (!list || envelope.signatures.length !== 1 || !(Date.parse(list.issuedAt) <= Date.now())) {
        throw new Error('Expected a verified staging list with one signer and no future issue date');
    }
    return { list, key: envelope.signatures[0].keyid };
}
const before = await verified(process.argv[2], policy);
if (!process.argv[3]) {
    const remaining = Date.parse(before.list.expiresAt) - Date.now();
    if (!Number.isFinite(remaining)) throw new Error('Invalid expiration date');
    console.log(remaining <= 16 * 86400000 ? 'due' : 'fresh');
} else {
    // A maintainer can revoke a release, but the CI credential must be a release key.
    const after = await verified(process.argv[3], {
        ...policy, revocationRule: { ...policy.revocationRule, signers: 'release' },
    });
    const checking = process.env.CHECK_ONLY === 'true';
    if (checking && Date.parse(before.list.expiresAt) <= Date.now()) {
        throw new Error('Published revocation list expired. Run the staging renewal before releasing.');
    }
    // Any release key in the staging policy may take over (ADR 0031). Engines that predate that key refuse the list
    // and must update; staging keeps no compatibility with them.
    if (before.key !== after.key) {
        console.log('::notice::Re-signing the staging list with a different release key than the published one.');
    }
    if (!isDeepStrictEqual(before.list.revoked, after.list.revoked) ||
        Date.parse(after.list.issuedAt) <= Date.parse(before.list.issuedAt) ||
        !(Date.parse(after.list.expiresAt) > Date.parse(before.list.expiresAt))) {
        throw new Error('Renewal must preserve all revocations and advance the dates');
    }
}
JS
}

state=$(check_list "$previous")
case "$state" in
    fresh)
        if [[ ${CHECK_ONLY:-false} != true ]]; then
            echo 'Staging revocation list verified. More than 16 days remain.'
            exit 0
        fi ;;
    due) ;;
    *) fail 'Unexpected revocation check result.' ;;
esac
# The CLI has a fixed output location. Keep even the dry-run copy private and out of artifact uploads.
ln -s "$work/candidate.json" "$next"
trap 'rm -f -- "$next"; rm -rf -- "$work"' EXIT
UI_RELEASE_KEY="$UI_RELEASE_KEY" bun run release:revocations --previous "$previous" >/dev/null
check_list "$previous" "$next"
if [[ ${CHECK_ONLY:-false} == true ]]; then
    echo 'Staging R2 read and release signature verified. No changes were uploaded.'
    exit 0
fi

# A concurrent manual revocation wins. On a conflict, retry the whole workflow from a fresh GET.
status=$(r2 --upload-file "$next" --header "If-Match: $etag" --header 'Content-Type: application/json' \
    --header 'Cache-Control: no-cache' --output /dev/null --write-out '%{http_code}')
[[ $status == 200 ]] || fail "Staging revocation update refused (HTTP $status). Recheck the current list."
status=$(r2 --output "$work/stored.json" --write-out '%{http_code}')
[[ $status == 200 ]] && cmp -s "$next" "$work/stored.json" || fail 'Could not verify the stored staging list.'
echo 'Renewed and verified the staging revocation list.'
