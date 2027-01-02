#!/bin/bash
# PreToolUse hook: deny every git push that targets main, master or dev.

input=$(cat)
cmd=$(jq -r '.tool_input.command // ""' <<<"$input")
cwd=$(jq -r '.cwd // "."' <<<"$input")

deny() {
  jq -n --arg reason "$1" '{
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: $reason
    }
  }'
  exit 0
}

msg="NOT ALLOWED: pushing to main, master or dev is forbidden in this repository. Push a feature branch instead."
protected='main|master|dev'

# Every "git ... push ..." segment of the command line.
segments=$(grep -oE 'git[^|;&]*[[:space:]]push([[:space:]][^|;&]*)?' <<<"$cmd") || exit 0

current=$(git -C "$cwd" symbolic-ref --short -q HEAD 2>/dev/null)

while IFS= read -r seg; do
  args=$(sed -E 's/^.*[[:space:]]push//' <<<"$seg")

  # Pushes every branch, protected ones included.
  grep -Eq -- '(^|[[:space:]])--(all|mirror)([[:space:]]|$)' <<<"$args" && deny "$msg"

  # Explicit destination: "origin main", "HEAD:dev", "+master", "refs/heads/main".
  grep -Eq "(^|[[:space:]:+]|refs/heads/)($protected)([[:space:]]|$)" <<<"$args" && deny "$msg"

  # No refspec, or HEAD: the push goes to the current branch.
  positional=$(tr ' ' '\n' <<<"$args" | grep -Ev '^(-.*)?$')
  count=$(grep -c . <<<"$positional")
  if [ "$count" -lt 2 ] || grep -Eq '^(HEAD|@)$' <<<"$positional"; then
    grep -Eqx "$protected" <<<"$current" && deny "$msg (current branch: $current)"
  fi
done <<<"$segments"

exit 0
