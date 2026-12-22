# IssuePulse — Open Source Issue Claim Detector

A Chrome / Edge (Manifest V3) extension that helps open-source contributors avoid duplicate work by showing real-time claim status directly on GitHub Issues.

## Extension Preview

![IssuePulse Extension Popup](assets/extension-popup.png)

## How It Works

![IssuePulse on GitHub Issues](assets/how-it-works.png)

On any `github.com/<owner>/<repo>/issues` list or individual issue page, IssuePulse checks open pull requests, issue assignees, and recent comments to classify each issue:

- **Available** — No open PR, assignee, or claim comment detected.
- **PR Open** — An active open or draft PR references or is linked to the issue.
- **PR Stale** — An open PR referencing the issue has had no activity past your threshold (default `30` days).
- **Claimed** — Assigned or recently claimed in comments (e.g., *"I'm working on this"*, *"Can I pick this up?"*, `/assign`).
- **Stale Claim** — Assigned or claimed past your configurable threshold (default `14` days) with no open PR.

### Additional Features
- **Interactive Filter Chips** (`All`, `Open to grab`, `Available`, `Stale`, `PR`, `Claimed`) at the top of GitHub issue lists, with persisted selection.
- **Click-to-Inspect Popovers** on issue list badges to preview claiming comments, PR titles, and direct links without leaving the list.
- **Detail Page Banner & "Copy ping" Helper** with direct links to referencing PRs/comments and a one-click polite ping message for stale claims.
- **Release-Claim & False-Positive Filtering** ignores bots, quoted replies, bystander questions, and clears claims when contributors step back.
- **Optional GitHub Token** enables fast **GraphQL batching** (including sidebar-linked PRs and deeper issue comment history) and raises API limits from `60` to `5,000` requests/hour.

## Install Locally (Developer Mode)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `oss-issue-guard` folder.
4. Visit any repository's **Issues** tab on GitHub.

## Tests

Run the zero-dependency unit test suite for `analyzer.js` with Node.js:

```bash
node --test analyzer.test.js
```

## Privacy

- Settings and optional GitHub token are stored locally in `chrome.storage.local`.
- Queries only GitHub's public API (`api.github.com`) when you view a GitHub Issues page or verify your token.
