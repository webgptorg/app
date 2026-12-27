#!/usr/bin/env bash
# Offline boundary tests. The release module tests exercise the real DSSE verifier and signer.
set -euo pipefail
unset CHECK_ONLY
script="$PWD/scripts/ui-staging-revocations.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export PATH="$work/bin:$PATH" LOG="$work/events"
export R2_ENDPOINT=https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com
export R2_BUCKET=ptbk-ui-releases-staging R2_ACCESS_KEY_ID=test-id R2_SECRET_ACCESS_KEY=test-secret
UI_RELEASE_KEY=$(node -p "require('node:crypto').randomBytes(32).toString('base64url')")
export UI_RELEASE_KEY

mkdir -p bin apps/engine-ui/{release,scripts/release,node_modules/tsx}
touch apps/engine-ui/node_modules/tsx/index.js
echo '{"type":"module"}' >apps/engine-ui/package.json
echo "export const readTrustPolicy = () => ({ profile: 'staging' });" >apps/engine-ui/scripts/release/trust-policy.ts
cat >apps/engine-ui/scripts/release/revocation-list.ts <<'JS'
export function readRevocationList(envelope, trust) {
    if (process.env.UI_RELEASE_KEY || process.env.R2_SECRET_ACCESS_KEY) throw new Error('credentials leaked');
    if (envelope?.maintainer && trust.revocationRule?.signers === 'release') return undefined;
    return envelope?.verified ? envelope.list : undefined;
}
JS
cat >bin/curl <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ -z ${UI_RELEASE_KEY:-}${R2_SECRET_ACCESS_KEY:-}${R2_ACCESS_KEY_ID:-} ]]
[[ "$*" != *test-secret* && "$*" != *test-id* && $1 == --disable ]]
[[ $(cat) == 'user = "test-id:test-secret"' ]]
[[ ${!#} == "$R2_ENDPOINT/$R2_BUCKET/release-log/revocations.json" ]]
[[ "$*" == *'--config -'* && "$*" == *'--aws-sigv4 aws:amz:auto:s3'* ]]
out='' upload='' match='' args="$*"
while (( $# )); do
    case $1 in
        --output) out=$2 ;;
        --upload-file) upload=$2 ;;
        --header) if [[ $2 == If-Match:* ]]; then match=$2; fi ;;
    esac
    shift
done
etag='"0123456789abcdef0123456789abcdef"'
if [[ -n $upload ]]; then
    [[ $match == "If-Match: $etag" && $upload == release/revocations.json ]]
    [[ -s $upload && "$args" == *'Cache-Control: no-cache'* ]]
    echo -n P >>"$LOG"
    if [[ $MODE == conflict ]]; then echo 412; else echo 200; fi
elif [[ -e release/revocations.json ]]; then
    echo -n V >>"$LOG"
    if [[ $MODE == badread ]]; then echo '{}' >"$out"; else cp release/revocations.json "$out"; fi
    echo 200
else
    echo -n G >>"$LOG"
    [[ "$args" == *'%header{etag}'* ]]
    node - >"$out" <<'JS'
const { MODE } = process.env;
const date = days => new Date(Date.now() + days * 86400000).toISOString();
const issuedAt = date(MODE === 'future' ? 1 : -13);
const expiresAt = date(MODE === 'fresh' || MODE === 'forged' ? 17 : MODE === 'expired' ? -1 : 16);
const list = { issuedAt, expiresAt, revoked: [{ version:'0.2.1', reason:'test' }] };
const signatures = [{ keyid:'old' }];
if (MODE === 'multiple') signatures.push({ keyid:'extra' });
console.log(JSON.stringify(MODE === 'null' ? null : { signatures, list, verified: MODE !== 'forged' }));
JS
    case $MODE in
        missing) echo "404:$etag" ;;
        weak) echo "200:W/$etag" ;;
        *) echo "200:$etag" ;;
    esac
fi
SH
cat >bin/bun <<'SH'
#!/usr/bin/env bash
set -euo pipefail
[[ $1 == run && $2 == release:revocations && $3 == --previous && $# == 4 && -s $4 ]]
[[ -n ${UI_RELEASE_KEY:-} && -z ${R2_ACCESS_KEY_ID:-}${R2_SECRET_ACCESS_KEY:-} ]]
[[ -L release/revocations.json ]]
echo -n S >>"$LOG"
[[ $MODE != signer_error ]]
node - "$4" >release/revocations.json <<'JS'
const previous = JSON.parse(require('node:fs').readFileSync(process.argv[2], 'utf8'));
const { MODE } = process.env;
if (MODE === 'rotate') previous.signatures[0].keyid = 'new';
if (MODE === 'drop') previous.list.revoked = [];
if (MODE === 'bad_signature') previous.verified = false;
if (MODE === 'maintainer') previous.maintainer = true;
if (MODE !== 'rollback') previous.list.issuedAt = new Date().toISOString();
previous.list.expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
console.log(JSON.stringify(previous));
JS
SH
chmod +x bin/{curl,bun}
check() {
    : >"$LOG"
    local outcome=ok
    MODE=$1 bash "$script" >run.log 2>&1 || outcome=failed
    if [[ $outcome != "$2" || $(<"$LOG") != "${3:-}" || -e apps/engine-ui/release/revocations.json ||
          -L apps/engine-ui/release/revocations.json ||
          $(<run.log) == *test-secret* || $(<run.log) == *"$UI_RELEASE_KEY"* ]]; then
        echo "Failed: $1 (result $outcome, events $(<"$LOG"))" >&2
        exit 1
    fi
}
check fresh ok G
check due ok GSPV
check expired ok GSPV
# Either staging release key may renew a list the other signed; a maintainer key may not.
check rotate ok GSPV
[[ $(<run.log) == *'::notice::'*'different release key'* ]]
for mode in missing weak forged future multiple null; do check "$mode" failed G; done
for mode in drop rollback signer_error bad_signature maintainer; do check "$mode" failed GS; done
check conflict failed GSP
check badread failed GSPV
R2_BUCKET=other check wrong-bucket failed
R2_ENDPOINT=https://other.invalid check wrong-endpoint failed
R2_SECRET_ACCESS_KEY=$'invalid"\nurl=other' check injection failed
CHECK_ONLY=typo check due failed
CHECK_ONLY=true check fresh ok GS
CHECK_ONLY=true check due ok GS
CHECK_ONLY=true check rotate ok GS
[[ $(<run.log) == *'::notice::'*'different release key'* ]]
CHECK_ONLY=true check forged failed G
for mode in expired maintainer bad_signature rollback drop signer_error; do CHECK_ONLY=true check "$mode" failed GS; done
echo 'Staging revocation renewal tests passed.'
