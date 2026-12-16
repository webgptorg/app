#!/usr/bin/env bash
# The coordinator always runs on main. The tag workflow gets no access to the release environment.
set -euo pipefail
export LC_ALL=C
die() { echo "::error::$1" >&2; exit 1; }
emit() { printf '%s=%s\n' "$1" "$2" >> "$GITHUB_OUTPUT"; }
mirror=https://ui.ptbk.link
repo=webgptorg/app
[[ $GITHUB_REPOSITORY == "$repo" && $GITHUB_REF == refs/heads/main && $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]] ||
    die 'Expected a main commit in webgptorg/app.'
[[ $GITHUB_RUN_NUMBER =~ ^[1-9][0-9]{0,8}$ ]] || die 'Invalid run number.'
base=$(jq -er '.version' apps/engine-ui/package.json)
[[ $base =~ ^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die 'Use a plain release version as the base.'
version="${BASH_REMATCH[1]}.${BASH_REMATCH[2]}.$((BASH_REMATCH[3] + 1))-staging.$GITHUB_RUN_NUMBER"
if [[ $GITHUB_EVENT_NAME == workflow_dispatch && $DRY_RUN == true ]]; then
    ((GITHUB_RUN_NUMBER < 900000000)) || die 'Dry-run range exhausted.'
    version="0.0.0-dryrun.$((100000000 + GITHUB_RUN_NUMBER))"
elif [[ $AUTO != true ]]; then
    die 'Staging publication is disabled.'
fi
tag=ui-v$version

fetch() {
    curl --disable --fail --silent --show-error --retry 3 --max-time 90 --max-filesize 67108864 "$mirror/$1" -o "$2"
}
tip() { gh api "repos/$repo/git/ref/heads/main" --jq .object.sha; }
# Both checks must refer to this exact commit. No PR checks, similarly named workflows or other tags.
wait_for_run() {
    local workflow=$1 branch=$2 run='' id status conclusion
    for _ in {1..210}; do
        run=$(gh api "repos/$repo/actions/workflows/$workflow/runs?event=push&head_sha=$GITHUB_SHA&per_page=100" |
            jq -r --arg ref "$branch" --arg sha "$GITHUB_SHA" --arg repo "$repo" '
                [.workflow_runs[] | select(.event == "push" and .head_branch == $ref and .head_sha == $sha
                    and .head_repository.full_name == $repo)] | first // empty | [.id,.status,.conclusion] | @tsv')
        if [[ -n $run ]]; then
            read -r id status conclusion <<<"$run"
            if [[ $status == completed ]]; then
                [[ $conclusion == success && $id =~ ^[0-9]+$ ]] || die "$workflow did not pass for $branch ($id)."
                echo "Verified $workflow run $id for $branch."
                emit run_id "$id"
                return
            fi
        fi
        if [[ $branch == main ]]; then
            local current
            current=$(tip)
            if [[ $current != "$GITHUB_SHA" ]]; then echo 'Superseded by another main push.'; exit 0; fi
        fi
        sleep 20
    done
    die "Timed out waiting for $workflow on $branch."
}

case ${1:-} in
    plan)
        [[ $(git rev-parse HEAD) == "$GITHUB_SHA" ]] || die 'Unexpected checkout.'
        if [[ $GITHUB_EVENT_NAME == push ]]; then
            # Diff against the actually published commit, so a failed run or a burst of merges never loses work.
            hint=$(mktemp)
            trap 'rm -f "$hint"' EXIT
            fetch ui/latest.json "$hint"
            latest=$(jq -er '.version' "$hint")
            [[ $latest =~ ^[0-9]+\.[0-9]+\.[0-9]+(-staging\.[0-9]+)?$ ]] || die 'Unexpected latest version.'
            fetch "ui/$latest/manifest.json" "$hint"
            previous=$(jq -er --arg version "$latest" 'select(.version == $version) | .commit' "$hint")
            [[ $previous =~ ^[a-f0-9]{40}$ ]] && git merge-base --is-ancestor "$previous" HEAD ||
                die 'Published UI is not an ancestor of this checkout. Inspect before cutting manually.'
            if git diff --quiet "$previous" HEAD -- apps/engine-ui packages/{ui,protocol,engine-api,release-tools} \
                package.json bun.lock bunfig.toml tsconfig.base.json .nvmrc ':(exclude)**/*.md'; then
                echo "UI unchanged since $latest."
                exit 0
            else
                [[ $? == 1 ]] || die 'Could not compare release inputs.'
            fi
        fi
        wait_for_run ci.yml main
        current=$(tip)
        [[ $current == "$GITHUB_SHA" ]] || { echo 'Superseded by another main push.'; exit 0; }
        emit tag "$tag"
        emit version "$version"
        ;;
    tag)
        [[ -n ${GH_TOKEN:-} ]] || die 'UI_STAGING_TAG_TOKEN is missing.'
        # A fine-grained token is needed because GITHUB_TOKEN pushes do not start a push workflow.
        current=$(tip)
        [[ $current == "$GITHUB_SHA" ]] || die 'Main advanced before tagging.'
        if git show-ref --verify --quiet "refs/tags/$tag"; then
            [[ $(git rev-parse "refs/tags/$tag") == "$GITHUB_SHA" ]] || die 'Tag collision. Never move a tag.'
        else
            gh api --method POST "repos/$repo/git/refs" -f ref="refs/tags/$tag" -f sha="$GITHUB_SHA" --silent
        fi
        echo "Using $tag at $GITHUB_SHA."
        ;;
    wait) wait_for_run ui-release.yml "$tag" ;;
    validate)
        [[ $R2_ENDPOINT == https://42b20127fa7293cb5160f22ed42ef43b.r2.cloudflarestorage.com &&
           $R2_BUCKET == ptbk-ui-releases-staging ]] || die 'Unexpected R2 target.'
        [[ $(git rev-parse HEAD) == "$GITHUB_SHA" ]] || die 'Unexpected publisher checkout.'
        cd apps/engine-ui/release
        # The artifacts are data only. Bind the only payload the Ed25519 signer will see to our tag and SHA.
        jq -es --arg tag "$tag" --arg version "$version" --arg sha "$GITHUB_SHA" \
            'length == 1 and (.[0] | .gitTag == $tag and .version == $version and .commit == $sha and .kind == "regular")' \
            release-payload.json >/dev/null
        jq -e --arg version "$version" --arg sha "$GITHUB_SHA" '.version == $version and .commit == $sha' manifest.json >/dev/null
        fetch release-log/revocations.json revocations.json
        jq -e 'type == "object"' revocations.json >/dev/null
        ;;
    smoke)
        work=$(mktemp -d)
        trap 'rm -rf "$work"' EXIT
        cd apps/engine-ui
        for path in "ui/$version/manifest.json" "ui/$version/engine-ui.tar.zst" "release-log/ui-$version.json" ui/latest.json; do
            file=${path##*/}
            if [[ $file == ui-*.json ]]; then file=release.json; fi
            fetch "$path" "$work/$file"
            if [[ $file == latest.json ]]; then
                jq -e --arg version "$version" '.version == $version' "$work/$file" >/dev/null
            else
                cmp "release/$file" "$work/$file"
            fi
        done
        fetch release-log/revocations.json "$work/revocations.json"
        jq -e 'type == "object"' "$work/revocations.json" >/dev/null
        bun run release:verify "$work"
        echo "Verified $mirror/ui/$version/manifest.json on the public mirror."
        ;;
    *) die 'Expected plan, tag, wait, validate or smoke.' ;;
esac
