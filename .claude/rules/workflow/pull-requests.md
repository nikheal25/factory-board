# A pull request is complete when it is opened

Made wrong on ticket 07: the pull request was opened with no video, files were left uncommitted, `gh` was called again and again afterwards, and the pull request was opened in the owner's browser to look at it.

- Before `gh pr create`: every change is committed, `git status` shows nothing, and the videos of the change working are recorded.
- The description has the videos when the pull request is created. `gh` cannot upload a file: drop the file into a comment box on GitHub's page, copy the link, leave the comment unposted, close the tab at once. That upload is the only use of a browser on GitHub. The walk of the real client before the pull request is not meant.
- After `gh pr create`, run nothing more: no further `gh` call, no browser, no merge. The owner merges. The one exception is a video the hook reports as missing: add it as `.claude/hooks/pull-request-needs-video.sh` says, then stop.
- Never open the pull request in the owner's browser to check it.
- Pull requests go to `main` of the owner's fork only: `gh pr create --repo nikheal25/factory-board --base main`. Never to `pingdotgg/t3code`.
- Commit messages carry no agent trailer. The model and harness go in the body line the standards ask for.
