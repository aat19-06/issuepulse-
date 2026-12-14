importScripts("analyzer.js");

const REPO_CACHE_TTL_MS = 10 * 60 * 1000;
const ISSUE_CACHE_TTL_MS = 5 * 60 * 1000;

const repoCache = new Map();
const issueCache = new Map();
const inflight = new Map();

async function getSettings() {
  const stored = await chrome.storage.local.get(["githubToken", "staleDays", "enabled"]);
  return {
    token: (stored.githubToken || "").trim(),
    staleDays: Number(stored.staleDays) > 0 ? Number(stored.staleDays) : 14,
    enabled: stored.enabled !== false,
  };
}

async function githubFetchJson(url, token) {
  const headers = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });

    const remaining = res.headers.get("X-RateLimit-Remaining");
    const limit = res.headers.get("X-RateLimit-Limit");
    const reset = res.headers.get("X-RateLimit-Reset");
    if (remaining !== null && limit !== null) {
      chrome.storage.local.set({
        rateLimit: {
          remaining: Number(remaining),
          limit: Number(limit),
          resetAt: reset ? Number(reset) * 1000 : null,
          updatedAt: Date.now(),
        },
      });
    }

    if (res.status === 403 || res.status === 429) {
      throw new Error("GitHub API rate limit reached — add an optional token in IssuePulse popup");
    }
    if (res.status === 404) {
      throw new Error("Repository or issue not accessible (private or not found)");
    }
    if (!res.ok) {
      throw new Error(`GitHub HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRepoSnapshot(owner, repo, token) {
  const key = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
  const cached = repoCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const inflightKey = `repo:${key}`;
  if (inflight.has(inflightKey)) {
    return inflight.get(inflightKey);
  }

  const promise = (async () => {
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const [pulls, comments, openItems] = await Promise.all([
      githubFetchJson(`${base}/pulls?state=open&per_page=100`, token),
      githubFetchJson(`${base}/issues/comments?sort=created&direction=desc&per_page=100`, token),
      githubFetchJson(`${base}/issues?state=open&sort=updated&direction=desc&per_page=100`, token),
    ]);

    const prsByIssue = new Map();
    if (Array.isArray(pulls)) {
      for (const pr of pulls) {
        const text = `${pr.title || ""}\n${pr.body || ""}`;
        const refs = self.IssuePulseAnalyzer.extractReferencedIssueNumbers(text, owner, repo);
        for (const num of refs) {
          if (!prsByIssue.has(num)) prsByIssue.set(num, []);
          prsByIssue.get(num).push({
            number: pr.number,
            title: pr.title || "",
            url: pr.html_url,
            draft: Boolean(pr.draft),
          });
        }
      }
    }

    const claimsByIssue = new Map();
    if (Array.isArray(comments)) {
      for (const c of comments) {
        const match = (c.issue_url || "").match(/\/issues\/(\d+)$/);
        if (!match) continue;
        const issueNum = Number(match[1]);
        if (!self.IssuePulseAnalyzer.isClaimComment(c.body, c.user)) continue;

        if (!claimsByIssue.has(issueNum)) claimsByIssue.set(issueNum, []);
        claimsByIssue.get(issueNum).push({
          author: c.user?.login || "contributor",
          createdAt: c.created_at,
          body: c.body || "",
          url: c.html_url || "",
        });
      }
    }

    const issueMetaByNumber = new Map();
    if (Array.isArray(openItems)) {
      for (const item of openItems) {
        if (item.pull_request) continue;
        issueMetaByNumber.set(item.number, {
          assignees: Array.isArray(item.assignees) ? item.assignees.map((a) => a.login) : [],
          updatedAt: item.updated_at || "",
        });
      }
    }

    const snapshot = { prsByIssue, claimsByIssue, issueMetaByNumber };
    repoCache.set(key, { data: snapshot, expiresAt: Date.now() + REPO_CACHE_TTL_MS });
    return snapshot;
  })();

  inflight.set(inflightKey, promise);
  try {
    return await promise;
  } finally {
    inflight.delete(inflightKey);
  }
}

async function analyzeIssueList({ owner, repo, issueNumbers, domAssignees = {} }) {
  const { token, staleDays, enabled } = await getSettings();
  if (!enabled) return { disabled: true, results: {} };

  const snapshot = await fetchRepoSnapshot(owner, repo, token);
  const results = {};

  for (const num of issueNumbers) {
    const meta = snapshot.issueMetaByNumber.get(num);
    const assignees = meta?.assignees?.length ? meta.assignees : domAssignees[num] || [];
    const updatedAt = meta?.updatedAt || "";
    const openPrs = snapshot.prsByIssue.get(num) || [];
    const claimComments = snapshot.claimsByIssue.get(num) || [];

    results[num] = self.IssuePulseAnalyzer.classifyIssue({
      assignees,
      updatedAt,
      openPrs,
      claimComments,
      staleDays,
    });
  }

  return { disabled: false, results };
}

async function analyzeIssueDetail({ owner, repo, issueNumber }) {
  const { token, staleDays, enabled } = await getSettings();
  if (!enabled) return { disabled: true };

  const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}#${issueNumber}`;
  const cached = issueCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { disabled: false, result: cached.data };
  }

  const inflightKey = `issue:${cacheKey}`;
  if (inflight.has(inflightKey)) {
    return { disabled: false, result: await inflight.get(inflightKey) };
  }

  const promise = (async () => {
    const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues/${issueNumber}`;
    const [issueData, comments, timeline] = await Promise.all([
      githubFetchJson(base, token),
      githubFetchJson(`${base}/comments?per_page=100`, token),
      githubFetchJson(`${base}/timeline?per_page=100`, token).catch(() => []),
    ]);

    const openPrsMap = new Map();

    // Timeline cross-referenced open PRs
    if (Array.isArray(timeline)) {
      for (const ev of timeline) {
        if (ev.event !== "cross-referenced") continue;
        const src = ev.source?.issue;
        if (src && src.pull_request && src.state === "open") {
          openPrsMap.set(src.number, {
            number: src.number,
            title: src.title || "",
            url: src.html_url,
            draft: Boolean(src.draft),
          });
        }
      }
    }

    // Merge cached repo open PRs if available
    const repoKey = `${owner.toLowerCase()}/${repo.toLowerCase()}`;
    const repoCached = repoCache.get(repoKey);
    if (repoCached && repoCached.expiresAt > Date.now()) {
      const repoPrs = repoCached.data.prsByIssue.get(issueNumber) || [];
      for (const pr of repoPrs) {
        if (!openPrsMap.has(pr.number)) openPrsMap.set(pr.number, pr);
      }
    }

    const claimComments = [];
    if (Array.isArray(comments)) {
      for (const c of comments) {
        if (!self.IssuePulseAnalyzer.isClaimComment(c.body, c.user)) continue;
        claimComments.push({
          author: c.user?.login || "contributor",
          createdAt: c.created_at,
          body: c.body || "",
          url: c.html_url || "",
        });
      }
    }

    const assignees = Array.isArray(issueData.assignees)
      ? issueData.assignees.map((a) => a.login)
      : [];

    const result = self.IssuePulseAnalyzer.classifyIssue({
      assignees,
      updatedAt: issueData.updated_at || "",
      openPrs: Array.from(openPrsMap.values()),
      claimComments,
      staleDays,
    });

    issueCache.set(cacheKey, { data: result, expiresAt: Date.now() + ISSUE_CACHE_TTL_MS });
    return result;
  })();

  inflight.set(inflightKey, promise);
  try {
    const result = await promise;
    return { disabled: false, result };
  } finally {
    inflight.delete(inflightKey);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.action === "ANALYZE_ISSUE_LIST") {
    analyzeIssueList(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ error: err.message || "Failed to analyze issues" }));
    return true;
  }

  if (message?.action === "ANALYZE_ISSUE_DETAIL") {
    analyzeIssueDetail(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ error: err.message || "Failed to analyze issue" }));
    return true;
  }

  if (message?.action === "CLEAR_CACHE") {
    repoCache.clear();
    issueCache.clear();
    sendResponse({ ok: true });
    return true;
  }

  return false;
});
