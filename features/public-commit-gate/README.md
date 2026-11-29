# Public commit gate

Use this feature before releasing the public plugin. It scans Git paths and the exact blob bytes Git has indexed, with no package installation or network access. Use Node.js 20+ and Git 2.40+. Git for Windows supplies the shell for the hook.

## Setup and checks

Copy `.githooks/pre-commit` and `features/public-commit-gate/` to the new repository. Copy the `.gitattributes` rule into the repository’s existing attributes file. Keep the hook executable when staging it with `git add --chmod=+x .githooks/pre-commit`. In a checkout dedicated to the public plugin, enable the versioned hook with `git config --local core.hooksPath .githooks`. If the checkout already has hooks, integrate the wrapper with those hooks before changing that setting.

| Run | Scope |
| --- | --- |
| `node features/public-commit-gate/check.mjs --staged` | The hook runs this for staged additions, updates and type changes. A rename scans the destination. A deletion with no remaining blob is skipped. |
| `node features/public-commit-gate/check.mjs --indexed` | Every stage-0 index entry, including unchanged tracked files. Run after staging the exact release/export contents. In CI, check out the intended revision and call this command directly. |
| `node --test features/public-commit-gate/check.test.mjs` | Generates synthetic inputs and runs real commits in disposable repositories. The test sets `core.hooksPath` only in its own fixture. |

Status 0 means the scan passed. Status 1 blocks for a rule or material needing manual review. Status 2 blocks when an input or Git operation cannot be read, an index is conflicted, or arguments are invalid. Findings give a rule and a file/line reference. A filename that matches a rule is represented by a numbered placeholder. Review that name in your local index. Matched values, lines and Git error text are omitted.

## Coverage and release review

The default checks cover private, shared and link-local IPv4, local and link-local IPv6, common internal DNS suffixes and unqualified URL hosts, local drive and home paths, UNC paths, and obvious credential literals and private-key markers. Standard loopback addresses, reserved documentation network addresses, example domains and relative paths are allowed. A finding can require human judgment even when the string was meant as an example.

Recognized binaries and archives, undecodable blobs, LFS pointers, submodules and blobs above 8 MiB stop the scan for review. Inspect their real contents separately. Review image pixels, metadata, attachments, generated files, release archives and history before making a repository public. Review branch names, tags, commit messages and author metadata as well. Check the exact staged export tree in CI with a reviewed copy of the scanner. A local hook runs checkout code and can be bypassed. A clean result gives no assurance about prior commits, non-indexed release files, encoded or unrecognized data, or privacy details outside its rules. Rotate any exposed credentials and review their copies before release.
