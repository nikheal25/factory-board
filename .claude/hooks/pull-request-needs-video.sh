#!/bin/bash
# PostToolUse hook: when a pull request was just created, tell the agent to add its video.

input=$(cat)
tool=$(jq -r '.tool_name // ""' <<<"$input")

# The settings file sends every Bash command here, and the tools that only create a
# pull request. In a shell, a pull request is created with "gh pr create". Any other tool
# that reaches this script, such as the one that stops a background command, created none.
case "$tool" in
  Bash)
    cmd=$(jq -r '.tool_input.command // ""' <<<"$input")
    grep -Eq '(^|[^[:alnum:]_-])gh([[:space:]][^|;&]*)?[[:space:]]pr[[:space:]]+create([[:space:]]|$)' <<<"$cmd" || exit 0
    ;;
  mcp__*__create_pull_request | mcp__*__pull_request_create) ;;
  *) exit 0 ;;
esac

instruction="A pull request was just created. The owner's rule: a pull request has a video of the change working in its description. If this one has no video yet, add it now, before anything else. Record the change working in a real client. Upload the file to the pull request on GitHub: gh cannot upload a file, so drop it into the pull request's comment box in a browser, copy the link GitHub gives, and leave the comment unposted. Put that link on a line of its own in the description with gh pr edit. Never commit the video (AGENTS.md, Standards D4). When the video is in the description, stop: do nothing else, and do not merge (Standards D6)."

jq -n --arg context "$instruction" '{
  hookSpecificOutput: {
    hookEventName: "PostToolUse",
    additionalContext: $context
  }
}'
exit 0
