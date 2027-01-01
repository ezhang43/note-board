## Claude Code setup: checks that follow the worktree (2027-01-01)

- When Claude edits a separate copy of the project (a worktree), the type check and the "this is a high-risk file" reminder now look at that copy. Before, they could look at the main folder, so a mistake or a risky file went unmentioned until GitHub's tests.
- In a copy where the packages aren't installed yet, the type check says so, with the command to run, instead of listing errors that aren't real.
- The high-risk reminder now says what really happens with a high-risk change: the crew coordinator merges it after checking it.
- The daily best-practices check also reads Anthropic's Security page.
- Nothing changes in the app.
