# IssuePulse — Open Source Issue Claim Detector

A Chrome / Edge (Manifest V3) extension that helps open-source contributors avoid duplicate work by showing real-time claim status directly on GitHub Issues.

## Extension Preview

![IssuePulse Extension Popup](assets/extension-popup.png)

## How It Works

![IssuePulse on GitHub Issues](assets/how-it-works.png)

On any `github.com/<owner>/<repo>/issues` list or individual issue page, IssuePulse checks open pull requests, issue assignees, and recent comments to classify each issue:

- **Available** — No open PR, assignee, or claim comment detected.
- **PR Open** — An open or draft PR references the issue (even if not formally linked).
- **Claimed** — Assigned or recently claimed in comments (e.g., *"I'm working on this"*, *"Assign me"*).
- **Stale Claim** — Assigned or claimed past your configurable threshold (default `14` days) with no open PR.

### Additional Features
- **Summary Bar & "Hide taken" filter** at the top of GitHub issue lists.
- **Detail Page Banner** with direct links to the referencing PR or claiming comment.
- **Optional GitHub Token** setting to raise API limits from `60` to `5,000` requests/hour.

## Install Locally (Developer Mode)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `oss-issue-guard` folder.
4. Visit any repository's **Issues** tab on GitHub.

## Privacy

- Settings and optional GitHub token are stored locally in `chrome.storage.local`.
- Queries only GitHub's public REST API (`api.github.com`) when you view a GitHub Issues page.
