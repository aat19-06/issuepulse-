// Shared issue claim analyzer for background service worker and content script.
(function (root) {
  const RESERVED_OWNERS = new Set([
    "features",
    "marketplace",
    "explore",
    "topics",
    "trending",
    "collections",
    "sponsors",
    "settings",
    "notifications",
    "pulls",
    "issues",
    "codespaces",
    "orgs",
    "users",
    "login",
    "signup",
    "pricing",
    "about",
    "enterprise",
    "apps",
    "search",
  ]);

  const CLAIM_PATTERNS = [
    /\b(?:i['’]?m|i\s+am|we['’]?re|we\s+are)\s+(?:currently\s+)?(?:working\s+on|looking\s+into|taking|picking(?:\s+(?:this|it))?\s+up|fixing)\b/i,
    /\b(?:can|may|could)\s+i\s+(?:please\s+)?(?:work\s+on|take|pick(?:\s+(?:this|it))?\s+up|claim|tackle|handle|fix|be\s+assigned)\b/i,
    /\b(?:please\s+)?assign\s+(?:this\s+|it\s+)?(?:to\s+)?me\b/i,
    /\bi['’]?(?:d|\s+would)\s+like\s+to\s+(?:work\s+on|take|claim|pick(?:\s+(?:this|it))?\s+up|fix|tackle)\b/i,
    /\bi(?:'ll|\s+will)\s+(?:work\s+on|take|fix|pick(?:\s+(?:this|it))?\s+up|submit\s+a\s+pr|open\s+a\s+pr)\b/i,
    /\b(?:i(?:'ve|\s+have|\s+am|'m)?|we(?:'ve|\s+have|\s+are|'re)?)\s+(?:already\s+)?(?:working\s+on|started(?:\s+working)?\s+on)\s+(?:a\s+)?(?:pr|pull\s+request|fix)\b/i,
    /\b(?:i(?:'ve|\s+have)?|we(?:'ve|\s+have)?)\s+(?:just\s+)?(?:opened|submitted|created|raised)\s+(?:a\s+)?(?:pr|pull\s+request)\b/i,
    /(?:^|\n)\s*(?:\/assign|\/claim|\.take|\.claim|!claim)\b/i,
  ];

  const QUESTION_CLAIM_RE = /^\s*(?:can|may|could)\s+i\b/i;

  const NEGATION_RE =
    /\b(?:not|isn't|aren't|stopped|no\s+longer)\s+working\s+on\b/i;

  const RELEASE_PATTERNS = [
    /\b(?:unassign(?:ing)?\s+myself|stepping\s+(?:back|away)|no\s+longer\s+working\s+on|stopped\s+working\s+on)\b/i,
    /\b(?:feel\s+free\s+to\s+(?:take|pick\s+up|claim)|anyone\s+(?:else\s+)?can\s+take|up\s+for\s+grabs)\b/i,
    /\b(?:won't|will\s+not|unable\s+to)\s+(?:be\s+able\s+to\s+)?(?:finish|complete|work\s+on)\b/i,
    /(?:^|\n)\s*(?:\/unassign|\.unassign)\b/i,
  ];

  function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function stripQuotedLines(text) {
    if (!text) return "";
    return text
      .split(/\r?\n/)
      .filter((line) => !/^\s*>/.test(line))
      .join("\n")
      .trim();
  }

  function parseGitHubIssuesUrl(href) {
    let url;
    try {
      url = new URL(href);
    } catch {
      return null;
    }

    if (url.hostname.toLowerCase() !== "github.com") return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 3) return null;

    const [owner, repo, section, fourth] = parts;
    if (!owner || !repo || RESERVED_OWNERS.has(owner.toLowerCase())) return null;
    if (section !== "issues") return null;

    if (!fourth) {
      return { type: "list", owner, repo };
    }
    if (/^\d+$/.test(fourth)) {
      return { type: "detail", owner, repo, issueNumber: Number(fourth) };
    }
    return null;
  }

  function extractReferencedIssueNumbers(text, owner, repo) {
    const numbers = new Set();
    if (!text) return numbers;

    // Match standalone #123 (not preceded by word chars, slashes, or hyphens like other/repo#123)
    const hashRe = /(?:^|[^\w/.-])#(\d+)\b/g;
    let m;
    while ((m = hashRe.exec(text)) !== null) {
      numbers.add(Number(m[1]));
    }

    if (owner && repo) {
      const escapedOwner = escapeRegExp(owner);
      const escapedRepo = escapeRegExp(repo);

      // Match explicit owner/repo#123 references for the current repo
      const crossRepoRe = new RegExp(
        `(?:^|[^\\w/.-])${escapedOwner}/${escapedRepo}#(\\d+)\\b`,
        "gi"
      );
      while ((m = crossRepoRe.exec(text)) !== null) {
        numbers.add(Number(m[1]));
      }

      // Match full GitHub issue URLs for the current repo
      const urlRe = new RegExp(
        `github\\.com/${escapedOwner}/${escapedRepo}/issues/(\\d+)\\b`,
        "gi"
      );
      while ((m = urlRe.exec(text)) !== null) {
        numbers.add(Number(m[1]));
      }
    }

    return numbers;
  }

  function isBotAuthor(user) {
    if (!user) return false;
    if (user.type === "Bot" || user.__typename === "Bot") return true;
    const login = (user.login || "").toLowerCase();
    return (
      login.endsWith("[bot]") ||
      login === "github-actions" ||
      login === "dependabot" ||
      login === "renovate"
    );
  }

  function isReleaseComment(body, user) {
    if (!body || isBotAuthor(user)) return false;
    const clean = stripQuotedLines(body);
    if (!clean) return false;
    return RELEASE_PATTERNS.some((re) => re.test(clean));
  }

  function isClaimComment(body, user) {
    if (!body || isBotAuthor(user)) return false;
    const clean = stripQuotedLines(body);
    if (!clean) return false;
    if (NEGATION_RE.test(clean) || isReleaseComment(clean, user)) return false;

    const trimmed = clean.trim();
    // Ignore questions from maintainers/bystanders ("Has anyone started working on a PR?")
    // while still allowing polite self-claim requests ("Can I work on this?").
    if (trimmed.endsWith("?") && !QUESTION_CLAIM_RE.test(trimmed)) {
      return false;
    }

    return CLAIM_PATTERNS.some((re) => re.test(clean));
  }

  function daysBetween(isoDate, nowMs = Date.now()) {
    if (!isoDate) return 0;
    const ms = new Date(isoDate).getTime();
    if (Number.isNaN(ms)) return 0;
    return Math.max(0, Math.floor((nowMs - ms) / (1000 * 60 * 60 * 24)));
  }

  function formatAge(days) {
    if (days === 0) return "today";
    if (days === 1) return "1d ago";
    return `${days}d ago`;
  }

  function filterActiveClaims(claimComments = [], releaseComments = []) {
    if (claimComments.length === 0) return [];
    if (releaseComments.length === 0) return claimComments;

    const latestReleaseByAuthor = new Map();
    for (const rel of releaseComments) {
      const authorKey = (rel.author || "").toLowerCase();
      const ts = new Date(rel.createdAt).getTime();
      if (!Number.isNaN(ts)) {
        const prev = latestReleaseByAuthor.get(authorKey) || 0;
        if (ts > prev) latestReleaseByAuthor.set(authorKey, ts);
      }
    }

    return claimComments.filter((claim) => {
      const authorKey = (claim.author || "").toLowerCase();
      const releaseTs = latestReleaseByAuthor.get(authorKey);
      if (!releaseTs) return true;
      const claimTs = new Date(claim.createdAt).getTime();
      return Number.isNaN(claimTs) || claimTs > releaseTs;
    });
  }

  function classifyIssue({
    state = "open",
    assignees = [],
    updatedAt = "",
    assigneeActivityAt = "",
    openPrs = [],
    claimComments = [],
    releaseComments = [],
    staleDays = 14,
    prStaleDays = 30,
    nowMs = Date.now(),
  }) {
    if (state && state.toLowerCase() === "closed") {
      return {
        status: "closed",
        label: "Closed",
        summary: "This issue is closed",
        linkUrl: "",
        linkText: "",
      };
    }

    if (openPrs.length > 0) {
      const sortedPrs = [...openPrs].sort((a, b) => {
        if (Boolean(a.draft) !== Boolean(b.draft)) return a.draft ? 1 : -1;
        const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return bTime - aTime;
      });
      const top = sortedPrs[0];
      const draftNote = top.draft ? " (Draft)" : "";
      const extra = sortedPrs.length > 1 ? ` +${sortedPrs.length - 1} more` : "";
      const prAgeDays = top.updatedAt ? daysBetween(top.updatedAt, nowMs) : null;

      if (prAgeDays !== null && prAgeDays >= prStaleDays) {
        return {
          status: "pr_stale",
          label: "PR Stale",
          summary: `PR #${top.number}${draftNote}${extra} inactive ${prAgeDays}d`,
          linkUrl: top.url,
          linkText: `View PR #${top.number}`,
          pr: top,
          ageDays: prAgeDays,
          claimer: top.author || "",
        };
      }

      const ageSuffix = prAgeDays !== null ? ` · updated ${formatAge(prAgeDays)}` : "";
      return {
        status: "pr_open",
        label: "PR Open",
        summary: `PR #${top.number}${draftNote}${extra} references this issue${ageSuffix}`,
        linkUrl: top.url,
        linkText: `View PR #${top.number}`,
        pr: top,
        ageDays: prAgeDays,
        claimer: top.author || "",
      };
    }

    const activeClaims = filterActiveClaims(claimComments, releaseComments);

    if (assignees.length > 0) {
      const names = assignees.map((a) => `@${a}`).join(", ");
      const referenceDate = assigneeActivityAt || updatedAt;
      const ageDays = daysBetween(referenceDate, nowMs);
      if (referenceDate && ageDays >= staleDays) {
        return {
          status: "stale_claim",
          label: "Stale Claim",
          summary: `Assigned to ${names} · inactive ${ageDays}d (no open PR)`,
          linkUrl: "",
          linkText: "",
          claimer: assignees[0],
          ageDays,
        };
      }
      return {
        status: "assigned",
        label: "Assigned",
        summary: `Assigned to ${names}${referenceDate ? ` · updated ${formatAge(ageDays)}` : ""}`,
        linkUrl: "",
        linkText: "",
        claimer: assignees[0],
        ageDays,
      };
    }

    if (activeClaims.length > 0) {
      const sorted = [...activeClaims].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const latest = sorted[0];
      const ageDays = daysBetween(latest.createdAt, nowMs);
      const snippet = latest.body.replace(/\s+/g, " ").trim().slice(0, 90);

      if (ageDays >= staleDays) {
        return {
          status: "stale_claim",
          label: "Stale Claim",
          summary: `@${latest.author} claimed ${formatAge(ageDays)} with no open PR`,
          linkUrl: latest.url || "",
          linkText: "View comment",
          snippet,
          claimer: latest.author,
          ageDays,
        };
      }

      return {
        status: "comment_claimed",
        label: "Claimed",
        summary: `@${latest.author} commented ${formatAge(ageDays)}: "${snippet}"`,
        linkUrl: latest.url || "",
        linkText: "View comment",
        snippet,
        claimer: latest.author,
        ageDays,
      };
    }

    return {
      status: "available",
      label: "Available",
      summary: "No open PR, assignee, or claim comment detected",
      linkUrl: "",
      linkText: "",
    };
  }

  root.IssuePulseAnalyzer = {
    parseGitHubIssuesUrl,
    extractReferencedIssueNumbers,
    isBotAuthor,
    isClaimComment,
    isReleaseComment,
    classifyIssue,
  };
})(typeof self !== "undefined" ? self : window);
