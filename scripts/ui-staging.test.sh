#!/usr/bin/env bash
# Local git history and fake GitHub/mirror commands. No network, tokens, or real release tags.
set -euo pipefail
script="$PWD/scripts/ui-staging.sh"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE
export PATH="$work/bin:$PATH" GITHUB_REPOSITORY=webgptorg/app GITHUB_REF=refs/heads/main
export GITHUB_RUN_NUMBER=12 GITHUB_EVENT_NAME=push GITHUB_OUTPUT="$work/output" AUTO=true DRY_RUN=false
export R2_ENDPOINT=https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com R2_BUCKET=ptbk-ui-releases-staging
mkdir -p bin apps/engine-ui/release packages/ui
git init -q -b main
git config user.name test
git config user.email test@example.invalid
commit() { git add apps packages; git commit -qm test; GITHUB_SHA=$(git rev-parse HEAD); export GITHUB_SHA; }
echo '{"version":"0.2.10"}' >apps/engine-ui/package.json
commit
export PREVIOUS=$GITHUB_SHA
cat >bin/curl <<'SH'
#!/usr/bin/env bash
set -eu
case "$*" in
    *ui/latest.json*) echo '{"version":"0.2.10"}' >"${!#}" ;;
    *ui/0.2.10/manifest.json*) echo "{\"version\":\"0.2.10\",\"commit\":\"$PREVIOUS\"}" >"${!#}" ;;
    *release-log/revocations.json*) if [[ -v REVOCATIONS ]]; then echo "$REVOCATIONS"; else echo '{"signatures":[]}'; fi >"${!#}" ;;
    *) exit 1 ;;
esac
SH
cat >bin/gh <<'SH'
#!/usr/bin/env bash
set -eu
case "$*" in
    *git/ref/heads/main*) echo "${TIP:-$GITHUB_SHA}"; exit ;;
    *git/refs*) echo "$*" >pushed; exit ;;
    *workflows/ci.yml*) branch=main ;;
    *workflows/ui-release.yml*) branch=ui-v0.2.11-staging.12 ;;
    *) exit 1 ;;
esac
jq -n --arg ref "$branch" --arg sha "$GITHUB_SHA" --arg conclusion "${RESULT:-success}" \
    '{workflow_runs: [{event:"pull_request",id:9,head_sha:$sha,head_branch:$ref,status:"completed",conclusion:"success",head_repository:{full_name:"webgptorg/app"}},
      {event:"push",id:42,head_sha:$sha,head_branch:$ref,status:"completed",conclusion:$conclusion,head_repository:{full_name:"webgptorg/app"}}]}'
SH
echo 'exit 1' >bin/sleep
chmod +x bin/*
check() { : >"$GITHUB_OUTPUT"; bash "$script" "$1"; }
reject() { if check "$1" 2>/dev/null; then echo "Unexpected success: $1"; exit 1; fi; }
echo docs >apps/engine-ui/README.md
commit
check plan
[[ ! -s $GITHUB_OUTPUT ]]
echo change >packages/ui/new.ts
commit
check plan
grep -qx 'tag=ui-v0.2.11-staging.12' "$GITHUB_OUTPUT"
grep -qx 'run_id=42' "$GITHUB_OUTPUT"
AUTO=false reject plan
GITHUB_REF=refs/heads/topic reject plan
GITHUB_REPOSITORY=fork/app reject plan
RESULT=failure reject plan
TIP=$PREVIOUS check plan
! grep -q '^tag=' "$GITHUB_OUTPUT" || exit 1
GITHUB_EVENT_NAME=workflow_dispatch DRY_RUN=true AUTO=false check plan
grep -qx 'tag=ui-v0.0.0-dryrun.100000012' "$GITHUB_OUTPUT"
GH_TOKEN='' reject tag
GH_TOKEN=test check tag
grep -q "ref=refs/tags/ui-v0.2.11-staging.12 -f sha=$GITHUB_SHA" pushed
git tag ui-v0.2.11-staging.12 "$PREVIOUS"
GH_TOKEN=test reject tag
check wait
grep -qx 'run_id=42' "$GITHUB_OUTPUT"
RESULT=cancelled reject wait
dir=apps/engine-ui/release
jq -n --arg commit "$GITHUB_SHA" '{version:"0.2.11-staging.12",gitTag:"ui-v0.2.11-staging.12",kind:"regular",commit:$commit}' >"$dir/release-payload.json"
cp "$dir/release-payload.json" "$dir/manifest.json"
check validate
R2_BUCKET=other reject validate
REVOCATIONS=null reject validate
sed -i 's/regular/security/' "$dir/release-payload.json"
reject validate
cp "$dir/manifest.json" "$dir/release-payload.json"
sed -i "s/$GITHUB_SHA/$PREVIOUS/" "$dir/manifest.json"
reject validate
echo 'Staging coordinator tests passed.'
