#!/usr/bin/env bash
# The last three steps of .github/workflows/engine-follow.yml. The gate jobs ran the NEW engine, so nothing they upload
# is ever run: result.txt and the logs are read as text, a Codex catalog is checked as data and written again by this
# repository's code. Every bump file is made here, from this checkout's code.
#
#   bump <gates> <out>       (job "bump": contents read, the token only for GitHub's API in lock-engines.ts)
#       per engine whose gate passed: versions.json, engines.lock.json and the guides or the Codex catalog, made by
#       engine-follow.ts prepare + lock-engines.ts, copied to <out>/bump-<engine>/ at their repository paths
#   build <gates> <bumps>    (job "report", step without a token; BUMP_DIGESTS: the bump job's output)
#       per engine: a local branch off origin/dev with the bump's files (exact paths, regular files only), or an issue
#       text; the plan of what to publish goes to $RUNNER_TEMP/publish.txt
#   publish                  (job "report", the only step with the token): push the branches, open the drafts / issues;
#       DRY_RUN=1 prints instead. A PR GitHub Actions may not open becomes an issue with the compare link.
# Versions come from the check job (CLAUDE_V, CODEX_V), never from an artifact. Never merges, queues or marks ready.
set -euo pipefail
CMD=${1:-}
SERVER="${GITHUB_SERVER_URL:-https://github.com}/${GITHUB_REPOSITORY:-trina-app/trina-ax}"
RUN_URL="$SERVER/actions/runs/${GITHUB_RUN_ID:-0}"
PLAN="$RUNNER_TEMP/publish.txt"

version_of() { if [ "$1" = claude ]; then echo "${CLAUDE_V:-}"; else echo "${CODEX_V:-}"; fi; }
name_of() { if [ "$1" = claude ]; then echo "Claude Code"; else echo "Codex CLI"; fi; }
key_of() { if [ "$1" = claude ]; then echo claude-code; else echo codex-cli; fi; }
# the bump's files at their repository paths (exactly these; anything else in a bump folder is refused)
bump_files() {  # engine version
  echo versions.json; echo scripts/linux/engines.lock.json
  if [ "$1" = claude ]; then printf '%s\n' docs/INSTALL.md docs/OFFICE.md docs/OFFICE.en.md docs/install/guide.html docs/office/guide.html scripts/office/README.txt
  else echo "scripts/linux/engines/codex-$2.model_catalog.json"; fi
}

case "$CMD" in
bump)
  GATES=$2 OUT=$3
  : > "$RUNNER_TEMP/bump-digests.txt"
  for engine in claude codex; do
    version=$(version_of "$engine"); [ -n "$version" ] || continue
    dir="$GATES/gate-$engine"; [ -d "$dir" ] || { echo "no gate result for $engine"; continue; }
    res=$(bun scripts/ci/engine-follow.ts check-gate "$dir" --engine "$engine" --version "$version")
    grep -qx 'ok=true' <<<"$res" || { echo "$engine $version: gate failed, no bump"; continue; }
    if [ "$engine" = codex ]; then bun scripts/ci/engine-follow.ts prepare --engine codex --version "$version" --catalog-file "$dir/catalog.json"
    else bun scripts/ci/engine-follow.ts prepare --engine claude --version "$version"; fi
    bun scripts/linux/lock-engines.ts
    while read -r f; do
      mkdir -p "$OUT/bump-$engine/$(dirname "$f")"; cp "$f" "$OUT/bump-$engine/$f"
      # each file's SHA-256 goes out through the job's outputs (not the artifact): the report takes only these bytes
      printf '%s\t%s\t%s\n' "$engine" "$f" "$(sha256sum "$f" | cut -d' ' -f1)" >> "$RUNNER_TEMP/bump-digests.txt"
    done < <(bump_files "$engine" "$version")
    git checkout -q -- . && git clean -qfd scripts/linux/engines
  done
  if [ -n "${GITHUB_OUTPUT:-}" ]; then { echo 'digests<<EOF_DIGESTS'; cat "$RUNNER_TEMP/bump-digests.txt"; echo 'EOF_DIGESTS'; } >> "$GITHUB_OUTPUT"; fi
  cat "$RUNNER_TEMP/bump-digests.txt"
  ;;
build)
  GATES=$2 BUMPS=$3
  : > "$PLAN"
  git fetch -q origin dev
  for engine in claude codex; do
    version=$(version_of "$engine"); [ -n "$version" ] || continue
    name=$(name_of "$engine"); key=$(key_of "$engine")
    dir="$GATES/gate-$engine"
    pinned=$(git show origin/dev:versions.json | bun -e "console.log(JSON.parse(await Bun.stdin.text())['$key'].split(' ')[0])")
    summary=$(bun scripts/ci/engine-follow.ts summary --engine "$engine" --from "$pinned" --to "$version" 2>/dev/null || echo "(release notes could not be read: read them by hand)")
    logs=false
    if [ -d "$dir" ] && res=$(bun scripts/ci/engine-follow.ts check-gate "$dir" --engine "$engine" --version "$version"); then
      ok=$(sed -n 's/^ok=//p' <<<"$res"); steps=$(sed -n 's/^steps=//p' <<<"$res"); logs=true
    else ok=false; steps="the gate gave no usable result (missing, or files it may not hold)"; fi
    bump="$BUMPS/bump-$engine"
    if [ "$ok" = true ] && [ -d "$bump" ]; then
      # exactly the expected regular files, each the bytes the bump job made (its SHA-256 from the job's outputs)
      if ! bun scripts/ci/engine-follow.ts check-bump "$bump" --engine "$engine" --version "$version"; then
        ok=false; steps="$steps; the bump files did not match the bump job's digests"
      fi
    elif [ "$ok" = true ]; then ok=false; steps="$steps; no bump was made"; fi
    if [ "$ok" = true ]; then
      branch="chore/engine-follow-$engine-$version"
      title="$name $version (engine follow, needs the human login check)"
      body="$RUNNER_TEMP/pr-$engine.md"
      # checked with this checkout's code before anything is committed: the lock matches the new versions.json
      bun scripts/ci/engine-follow.ts verify-lock --lock "$bump/scripts/linux/engines.lock.json" --versions "$bump/versions.json"
      # the branch in its own worktree: this checkout (and this script) stay as they are
      wt="$RUNNER_TEMP/bump-wt-$engine"
      git worktree add -q -f -B "$branch" "$wt" origin/dev
      while read -r f; do cp "$bump/$f" "$wt/$f"; done < <(bump_files "$engine" "$version")
      while read -r f; do git -C "$wt" add -- "$f"; done < <(bump_files "$engine" "$version")
      git -C "$wt" -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" commit -q -m "$name $version: move the pin (engine follow)"
      git worktree remove -f "$wt"
      {
        echo "Opened by the daily engine follow ($RUN_URL). **Draft: not ready until a person did the checks below.**"
        echo
        echo "Moves \`$key\` from $pinned to $version: versions.json and scripts/linux/engines.lock.json (lock-engines.ts)."
        if [ "$engine" = codex ]; then
          echo "The Codex model catalog (scripts/linux/engines/codex-$version.model_catalog.json) comes from the list this Codex"
          echo "**carries itself** (\`codex debug models --bundled\`), because CI has no account. Replace it with one from an account's"
          echo "models_cache.json of this version before merging: \`bun scripts/linux/lock-engines.ts --codex-models <models_cache.json>\`."
        else echo "The guides' install line moved with it (tests/unit/docs-claude-pin.test.ts)."; fi
        echo; echo "## What CI ran (no login)"; echo "$steps"; echo
        echo "## What a person must still do (CI holds no Claude or ChatGPT login)"
        if [ "$engine" = claude ]; then
          echo "- [ ] \`bun tests/engine/lockdown-claude.ts\` with the real binary on the office Mac's login"
          echo "- [ ] one real Claude sign-in: Admin › AI connections › Claude subscription › Sign in in the browser; one answer works"
        else
          echo "- [ ] \`bun tests/engine/lockdown-codex.ts\` with \`MYCEL_CODEX_BIN\` = this Codex on the office Mac's login"
          echo "- [ ] the catalog from an account's models_cache.json (above)"
        fi
        echo "- [ ] read every flagged release note item below"
        echo "- [ ] push once (or close and reopen): a change made by GITHUB_TOKEN starts no CI"
        echo; echo "Version impact: patch (an engine update; a root update for Linux and Docker)."; echo; echo "$summary"
      } > "$body"
      printf 'pr\t%s\t%s\t%s\n' "$branch" "$title" "$body" >> "$PLAN"
    else
      title="$name $version: engine follow gate failed"
      body="$RUNNER_TEMP/issue-$engine.md"
      {
        echo "The daily engine follow ran the no-login gate on $name $version (pinned: $pinned) and it failed: $RUN_URL"
        echo; echo "Steps: $steps"; echo
        for f in "$dir"/logs/*.log; do
          [ "$logs" = true ] || break
          [ -f "$f" ] && [ ! -L "$f" ] || continue
          echo "<details><summary>$(basename "$f")</summary>"; echo; echo '```'
          # text only, blanked again here (the gate's own blanking ran next to the engine)
          bun scripts/ci/engine-follow.ts redact "$f" | grep -E '^(FAIL|PASS|ok |\(fail\)|error|[0-9]+/[0-9]+ checks)' | head -120 | tr '`' "'" || true
          echo '```'; echo "</details>"; echo
        done
        echo "Secrets and sign-in values are blanked (engine-follow.ts redact). Do not loosen a lockdown test to pass this: find what changed."
        echo; echo "$summary"
      } > "$body"
      printf 'issue\t-\t%s\t%s\n' "$title" "$body" >> "$PLAN"
    fi
  done
  ;;
publish)
  DRY=${DRY_RUN:-1}
  [ -f "$PLAN" ] || exit 0
  label() { gh label create "$1" --color "$2" --description "$3" >/dev/null 2>&1 || true; }
  while IFS=$'\t' read -r kind branch title body; do
    if [ "$DRY" = 1 ]; then
      if [ "$kind" = pr ]; then echo "=== DRY RUN: would push $branch and open the draft PR '$title' (or, as Actions may not open PRs here, an issue with the compare link)"
      else echo "=== DRY RUN: would open or comment on the issue '$title'"; fi
      head -c 6000 "$body"; echo; continue
    fi
    if [ "$kind" = pr ]; then
      label engine-bump 1D76DB "A pinned AI engine moves"
      label needs-human-login-check D93F0B "A person must run the login-bound engine checks first"
      git -c "http.extraheader=AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')" push -q -f origin "$branch:refs/heads/$branch"
      if ! gh pr create --draft --base dev --head "$branch" --title "$title" --body-file "$body" --label engine-bump --label needs-human-login-check; then
        # this repository does not let Actions open PRs (the default): the branch and the compare link in an issue
        gh issue create --title "$title" --label engine-bump --label needs-human-login-check \
          --body "$(printf 'The branch **%s** has the bump; this repository does not let Actions open PRs. Open it as a draft: %s/compare/dev...%s?expand=1\n\n' "$branch" "$SERVER" "$branch"; cat "$body")"
      fi
    else
      label engine-bump-blocked B60205 "The engine follow gate failed on a new engine release"
      existing=$(gh issue list --state open --label engine-bump-blocked --search "\"$title\" in:title" --json number --jq '.[0].number // empty')
      if [ -n "$existing" ]; then gh issue comment "$existing" --body-file "$body"; else gh issue create --title "$title" --label engine-bump-blocked --body-file "$body"; fi
    fi
  done < "$PLAN"
  ;;
*) echo "usage: engine-follow-report.sh bump <gates> <out> | build <gates> <bumps> | publish" >&2; exit 2 ;;
esac
