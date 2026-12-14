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
    /\b(?:i['’]?m|i\s+am)\s+(?:currently\s+)?(?:working\s+on|looking\s+into|taking|picking\s+up|fixing)\b/i,
    /\b(?:can|may|could)\s+i\s+(?:please\s+)?(?:work\s+on|take|pick\s+up|claim|tackle|handle|fix|be\s+assigned)\b/i,
    /\b(?:please\s+)?assign\s+(?:this\s+|it\s+)?(?:to\s+)?me\b/i,
    /\bi['’]?(?:d| would)\s+like\s+to\s+(?:work\s+on|take|claim|pick\s+up|fix|tackle)\b/i,
    /\bi(?:'ll|\s+will)\s+(?:work\s+on|take|fix|pick\s+this\s+up|submit\s+a\s+pr|open\s+a\s+pr)\b/i,
    /\b(?:working\s+on|started)\s+(?:a\s+)?(?:pr|pull\s+request|fix)\b/i,
    /\b(?:opened|submitted)\s+(?:a\s+)?(?:pr|pull\s+request)\b/i,
  ];

  const NEGATION_RE = /\b(?:not|isn't|aren't|stopped|no\s+longer)\s+working\s+on\b/i;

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

    const hashRe = /(?:^|[^\w/])#(\d+)\b/g;
    let m;
    while ((m = hashRe.exec(text)) !== null) {
      numbers.add(Number(m[1]));
    }

    if (owner && repo) {
      const escapedOwner = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const urlRe = new RegExp(
        `github\\.com/${escapedOwner}/${escapedRepo}/issues/(\\d+)`,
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
    if (user.type === "Bot") return true;
    const login = (user.login || "").toLowerCase();
    return login.endsWith("[bot]") || login === "github-actions";
  }

  function isClaimComment(body, user) {
    if (!body || isBotAuthor(user)) return false;
    if (NEGATION_RE.test(body)) return false;
    return CLAIM_PATTERNS.some((re) => re.test(body));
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

  function classifyIssue({
    assignees = [],
    updatedAt = "",
    openPrs = [],
    claimComments = [],
    staleDays = 14,
    nowMs = Date.now(),
  }) {
    if (openPrs.length > 0) {
      const top = openPrs[0];
      const draftNote = top.draft ? " (Draft)" : "";
      const extra = openPrs.length > 1 ? ` +${openPrs.length - 1} more` : "";
      return {
        status: "pr_open",
        label: "PR Open",
        summary: `PR #${top.number}${draftNote}${extra} references this issue`,
        linkUrl: top.url,
        linkText: `View PR #${top.number}`,
        pr: top,
      };
    }

    if (assignees.length > 0) {
      const names = assignees.map((a) => `@${a}`).join(", ");
      const ageDays = daysBetween(updatedAt, nowMs);
      if (updatedAt && ageDays >= staleDays) {
        return {
          status: "stale_claim",
          label: "Stale Claim",
          summary: `Assigned to ${names} · inactive ${ageDays}d (no open PR)`,
          linkUrl: "",
          linkText: "",
        };
      }
      return {
        status: "assigned",
        label: "Assigned",
        summary: `Assigned to ${names}${updatedAt ? ` · updated ${formatAge(ageDays)}` : ""}`,
        linkUrl: "",
        linkText: "",
      };
    }

    if (claimComments.length > 0) {
      // Pick the most recent claim comment
      const sorted = [...claimComments].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const latest = sorted[0];
      const ageDays = daysBetween(latest.createdAt, nowMs);
      const snippet = latest.body.replace(/\s+/g, " ").trim().slice(0, 80);

      if (ageDays >= staleDays) {
        return {
          status: "stale_claim",
          label: "Stale Claim",
          summary: `@${latest.author} claimed ${formatAge(ageDays)} with no open PR`,
          linkUrl: latest.url || "",
          linkText: "View comment",
          snippet,
        };
      }

      return {
        status: "comment_claimed",
        label: "Claimed",
        summary: `@${latest.author} commented ${formatAge(ageDays)}: "${snippet}"`,
        linkUrl: latest.url || "",
        linkText: "View comment",
        snippet,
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
    isClaimComment,
    classifyIssue,
  };
})(typeof self !== "undefined" ? self : window);
