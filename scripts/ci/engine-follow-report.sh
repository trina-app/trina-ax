#!/usr/bin/env bash
# The report job of .github/workflows/engine-follow.yml: for each engine the gate ran, a DRAFT bump PR into dev when
# every gate step passed, else one issue with the failing output (already blanked by engine-follow.ts redact).
#   bash scripts/ci/engine-follow-report.sh <dir with gate-claude/ and gate-codex/ artifacts>
# DRY_RUN=1: print what would be written, write nothing. GITHUB_TOKEN only (GH_TOKEN for gh). Never merges or queues.
set -euo pipefail
GATES=$1
DRY=${DRY_RUN:-1}
REPO_DIR=$(pwd)
SERVER="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-trina-app/trina-ax}"
RUN_URL="$SERVER/actions/runs/${GITHUB_RUN_ID:-0}"

label() {  # name color description (created once; the job has issues: write)
  [ "$DRY" = 1 ] && return 0
  gh label create "$1" --color "$2" --description "$3" >/dev/null 2>&1 || true
}

for dir in "$GATES"/gate-*; do
  [ -f "$dir/result.txt" ] || continue
  engine=$(sed -n 's/^engine=//p' "$dir/result.txt"); version=$(sed -n 's/^version=//p' "$dir/result.txt")
  ok=$(sed -n 's/^ok=//p' "$dir/result.txt"); steps=$(sed -n 's/^steps=//p' "$dir/result.txt")
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "bad version in $dir"; continue; }
  case "$engine" in claude) name="Claude Code"; key=claude-code ;; codex) name="Codex CLI"; key=codex-cli ;; *) continue ;; esac
  pinned=$(bun -e "console.log(require('./versions.json')['$key'].split(' ')[0])")
  summary=$(bun scripts/ci/engine-follow.ts summary --engine "$engine" --from "$pinned" --to "$version" 2>/dev/null || echo "(release notes could not be read: read them by hand)")

  if [ "$ok" = true ]; then
    branch="chore/engine-follow-$engine-$version"
    title="$name $version (engine follow, needs the human login check)"
    body="$RUNNER_TEMP/pr-$engine.md"
    {
      echo "Opened by the daily engine follow ($RUN_URL). **Draft: not ready until a person did the checks below.**"
      echo
      echo "Moves \`$key\` from $pinned to $version: versions.json and scripts/linux/engines.lock.json (lock-engines.ts)."
      if [ "$engine" = codex ]; then
        echo "The Codex model catalog (scripts/linux/engines/codex-$version.model_catalog.json) comes from the list this Codex"
        echo "**carries itself** (\`codex debug models --bundled\`), because CI has no account. Replace it with one from an account's"
        echo "models_cache.json of this version before merging: \`bun scripts/linux/lock-engines.ts --codex-models <models_cache.json>\`."
      else
        echo "The guides' install line moved with it (tests/unit/docs-claude-pin.test.ts)."
      fi
      echo
      echo "## What CI ran (no login)"
      echo "$steps"
      echo
      echo "## What a person must still do (CI holds no Claude or ChatGPT login)"
      if [ "$engine" = claude ]; then
        echo "- [ ] \`bun tests/engine/lockdown-claude.ts\` with the real binary on the office Mac's login"
        echo "- [ ] one real Claude sign-in: Admin › AI connections › Claude subscription › Sign in in the browser; one answer works"
      else
        echo "- [ ] \`bun tests/engine/lockdown-codex.ts\` with \`MYCEL_CODEX_BIN\` = this Codex on the office Mac's login"
        echo "- [ ] the catalog from an account's models_cache.json (above)"
      fi
      echo "- [ ] read every flagged release note item below"
      echo "- [ ] push once (or close and reopen): a PR made by GITHUB_TOKEN starts no CI"
      echo
      echo "Version impact: patch (an engine update; a root update for Linux and Docker)."
      echo
      echo "$summary"
    } > "$body"
    if [ "$DRY" = 1 ]; then echo "=== DRY RUN: would open a draft PR '$title' from $branch"; head -c 6000 "$body"; echo; continue; fi
    label engine-bump 1D76DB "A pinned AI engine moves"
    label needs-human-login-check D93F0B "A person must run the login-bound engine checks first"
    git fetch -q origin dev
    git switch -q -C "$branch" origin/dev
    # versions.json, engines.lock.json (lock-engines.ts ran in the gate: gpg-checked manifest, GitHub digests), the guides
    # or the Codex catalog
    tar -xzf "$dir/changed.tgz" -C "$REPO_DIR"
    bun scripts/ci/engine-follow.ts verify-lock
    git add versions.json docs scripts/office/README.txt scripts/linux/engines.lock.json scripts/linux/engines
    git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" commit -q -m "$name $version: move the pin (engine follow)"
    git push -q -f origin "$branch"
    if ! gh pr create --draft --base dev --head "$branch" --title "$title" --body-file "$body" --label engine-bump --label needs-human-login-check; then
      # Actions may not open PRs in this repository: an issue with the branch instead
      gh issue create --title "$title" --label engine-bump --label needs-human-login-check \
        --body "$(printf 'The branch **%s** has the bump; this repository does not let Actions open PRs. Open it: %s/compare/dev...%s?expand=1\n\n' "$branch" "$SERVER" "$branch"; cat "$body")"
    fi
    git switch -q -
  else
    title="$name $version: engine follow gate failed"
    body="$RUNNER_TEMP/issue-$engine.md"
    {
      echo "The daily engine follow ran the no-login gate on $name $version (pinned: $pinned) and it failed: $RUN_URL"
      echo
      echo "Steps: $steps"
      echo
      for f in "$dir"/logs/*.log; do
        [ -f "$f" ] || continue
        echo "<details><summary>$(basename "$f")</summary>"; echo; echo '```'
        grep -E '^(FAIL|PASS|ok |\(fail\)|error|[0-9]+/[0-9]+ checks)' "$f" | head -120 || true
        echo '```'; echo "</details>"; echo
      done
      echo "Secrets and sign-in values are blanked (engine-follow.ts redact). Do not loosen a lockdown test to pass this: find what changed."
      echo
      echo "$summary"
    } > "$body"
    if [ "$DRY" = 1 ]; then echo "=== DRY RUN: would open the issue '$title'"; head -c 6000 "$body"; echo; continue; fi
    label engine-bump-blocked B60205 "The engine follow gate failed on a new engine release"
    existing=$(gh issue list --state open --label engine-bump-blocked --search "\"$name $version\" in:title" --json number --jq '.[0].number // empty')
    if [ -n "$existing" ]; then gh issue comment "$existing" --body-file "$body"; else gh issue create --title "$title" --label engine-bump-blocked --body-file "$body"; fi
  fi
done
