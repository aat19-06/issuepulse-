const test = require("node:test");
const assert = require("node:assert/strict");

global.window = global;
require("./analyzer.js");

const {
  parseGitHubIssuesUrl,
  extractReferencedIssueNumbers,
  isBotAuthor,
  isClaimComment,
  isReleaseComment,
  classifyIssue,
} = global.IssuePulseAnalyzer;

test("parseGitHubIssuesUrl identifies list, detail, and ignores non-issue routes", () => {
  assert.deepEqual(
    parseGitHubIssuesUrl("https://github.com/facebook/react/issues"),
    { type: "list", owner: "facebook", repo: "react" }
  );
  assert.deepEqual(
    parseGitHubIssuesUrl("https://github.com/facebook/react/issues/12345"),
    { type: "detail", owner: "facebook", repo: "react", issueNumber: 12345 }
  );
  assert.equal(parseGitHubIssuesUrl("https://github.com/explore/react/issues"), null);
  assert.equal(parseGitHubIssuesUrl("https://github.com/facebook/react/pulls"), null);
  assert.equal(parseGitHubIssuesUrl("https://github.com/facebook/react/issues/new"), null);
});

test("extractReferencedIssueNumbers handles #123, owner/repo#123, URLs, and skips foreign repos", () => {
  const refs = extractReferencedIssueNumbers(
    "Fixes #42, closes acme/widgets#99, ignores other/repo#777, see https://github.com/acme/widgets/issues/105",
    "acme",
    "widgets"
  );
  assert.deepEqual([...refs].sort((a, b) => a - b), [42, 99, 105]);
});

test("isClaimComment detects self-claims and slash commands while filtering questions, quotes, bots, and negations", () => {
  const human = { login: "alice", type: "User" };
  const bot = { login: "github-actions[bot]", type: "Bot" };

  assert.equal(isClaimComment("I'm working on this!", human), true);
  assert.equal(isClaimComment("Can I pick this up?", human), true);
  assert.equal(isClaimComment("Please assign this to me", human), true);
  assert.equal(isClaimComment("/assign", human), true);
  assert.equal(isClaimComment("I have opened a PR for this", human), true);

  // False positive guards
  assert.equal(isClaimComment("Has anyone started working on a PR?", human), false);
  assert.equal(isClaimComment("I am no longer working on this", human), false);
  assert.equal(isClaimComment("> I'm working on this\nLooks cool!", human), false);
  assert.equal(isClaimComment("I'm working on this", bot), false);
  assert.equal(isBotAuthor({ login: "renovate", type: "User" }), true);
});

test("isReleaseComment detects stepping back and release phrases", () => {
  const human = { login: "bob", type: "User" };
  assert.equal(isReleaseComment("Stepping back from this, feel free to take it.", human), true);
  assert.equal(isReleaseComment("/unassign", human), true);
  assert.equal(isReleaseComment("I'm working on this now", human), false);
});

test("classifyIssue handles closed, pr_open, pr_stale, assigned, stale_claim, release clearing, and available", () => {
  const nowMs = new Date("2026-06-20T12:00:00Z").getTime();

  assert.equal(classifyIssue({ state: "closed", nowMs }).status, "closed");

  const prOpen = classifyIssue({
    openPrs: [
      {
        number: 55,
        url: "https://github.com/a/b/pull/55",
        draft: false,
        updatedAt: "2026-06-18T12:00:00Z",
        author: "carol",
      },
    ],
    nowMs,
  });
  assert.equal(prOpen.status, "pr_open");

  const prStale = classifyIssue({
    openPrs: [
      {
        number: 12,
        url: "https://github.com/a/b/pull/12",
        draft: true,
        updatedAt: "2026-05-01T12:00:00Z",
        author: "dave",
      },
    ],
    prStaleDays: 30,
    nowMs,
  });
  assert.equal(prStale.status, "pr_stale");
  assert.equal(prStale.label, "PR Stale");

  // Released claim makes issue available again
  const released = classifyIssue({
    claimComments: [
      {
        author: "alice",
        createdAt: "2026-06-10T12:00:00Z",
        body: "I'm working on this",
        url: "https://github.com/a/b/issues/1#issuecomment-1",
      },
    ],
    releaseComments: [
      {
        author: "alice",
        createdAt: "2026-06-12T12:00:00Z",
        body: "Stepping back, feel free to take this",
      },
    ],
    nowMs,
  });
  assert.equal(released.status, "available");

  // Assignee inactivity uses assigneeActivityAt when supplied
  const staleAssignee = classifyIssue({
    assignees: ["eve"],
    updatedAt: "2026-06-19T12:00:00Z",
    assigneeActivityAt: "2026-05-30T12:00:00Z",
    staleDays: 14,
    nowMs,
  });
  assert.equal(staleAssignee.status, "stale_claim");
  assert.equal(staleAssignee.claimer, "eve");
});
