importScripts("analyzer.js");

const REPO_CACHE_TTL_MS = 10 * 60 * 1000;
const ISSUE_CACHE_TTL_MS = 5 * 60 * 1000;
const GRAPHQL_BATCH_SIZE = 30;

const repoCache = new Map();
const issueCache = new Map();
const inflight = new Map();

async function getSettings() {
  const stored = await chrome.storage.local.get([
    "githubToken",
    "staleDays",
    "prStaleDays",
    "enabled",
  ]);
  return {
    token: (stored.githubToken || "").trim(),
    staleDays: Number(stored.staleDays) > 0 ? Number(stored.staleDays) : 14,
    prStaleDays: Number(stored.prStaleDays) > 0 ? Number(stored.prStaleDays) : 30,
    enabled: stored.enabled !== false,
  };
}

function recordRateLimit(headers) {
  const remaining = headers.get("X-RateLimit-Remaining");
  const limit = headers.get("X-RateLimit-Limit");
  const reset = headers.get("X-RateLimit-Reset");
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
    recordRateLimit(res.headers);

    if (res.status === 401) {
      throw new Error("GitHub token is invalid or expired — update it in IssuePulse popup");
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

async function githubGraphql(query, variables, token) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);
  try {
    const res = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    });
    recordRateLimit(res.headers);

    if (res.status === 401) {
      throw new Error("GitHub token is invalid or expired — update it in IssuePulse popup");
    }
    if (res.status === 403 || res.status === 429) {
      throw new Error("GitHub API rate limit reached");
    }
    if (!res.ok) {
      throw new Error(`GitHub GraphQL HTTP ${res.status}`);
    }
    const payload = await res.json();
    if (!payload?.data?.repository) {
      const msg = payload?.errors?.[0]?.message || "GraphQL query returned no repository data";
      throw new Error(msg);
    }
    return payload.data.repository;
  } finally {
    clearTimeout(timer);
  }
}

function buildGraphqlIssueBatchQuery(issueNumbers) {
  const fields = issueNumbers
    .map(
      (num, idx) => `
      i${idx}: issue(number: ${Number(num)}) {
        number
        state
        updatedAt
        assignees(first: 10) { nodes { login } }
        comments(last: 25) {
          nodes {
            author { login __typename }
            body
            createdAt
            url
          }
        }
        timelineItems(last: 20, itemTypes: [CROSS_REFERENCED_EVENT, CONNECTED_EVENT, ASSIGNED_EVENT]) {
          nodes {
            __typename
            ... on CrossReferencedEvent {
              source {
                ... on PullRequest {
                  number
                  title
                  url
                  state
                  isDraft
                  updatedAt
                  author { login }
                }
              }
            }
            ... on ConnectedEvent {
              subject {
                ... on PullRequest {
                  number
                  title
                  url
                  state
                  isDraft
                  updatedAt
                  author { login }
                }
              }
            }
            ... on AssignedEvent {
              createdAt
              assignee {
                ... on User { login }
              }
            }
          }
        }
      }`
    )
    .join("\n");

  return `
    query($owner: String!, $repo: String!) {
      repository(owner: $owner, name: $repo) {
        ${fields}
      }
    }
  `;
}

function classifyGraphqlIssueNode(node, staleDays, prStaleDays) {
  const assignees = Array.isArray(node.assignees?.nodes)
    ? node.assignees.nodes.map((a) => a.login).filter(Boolean)
    : [];
  const assigneeSet = new Set(assignees.map((a) => a.toLowerCase()));

  const openPrsMap = new Map();
  let lastAssignedAt = "";

  const timelineNodes = node.timelineItems?.nodes || [];
  for (const ev of timelineNodes) {
    if (!ev) continue;
    if (ev.__typename === "CrossReferencedEvent" && ev.source?.number) {
      const pr = ev.source;
      if (pr.state === "OPEN") {
        openPrsMap.set(pr.number, {
          number: pr.number,
          title: pr.title || "",
          url: pr.url,
          draft: Boolean(pr.isDraft),
          updatedAt: pr.updatedAt || "",
          author: pr.author?.login || "",
        });
      }
    } else if (ev.__typename === "ConnectedEvent" && ev.subject?.number) {
      const pr = ev.subject;
      if (pr.state === "OPEN") {
        openPrsMap.set(pr.number, {
          number: pr.number,
          title: pr.title || "",
          url: pr.url,
          draft: Boolean(pr.isDraft),
          updatedAt: pr.updatedAt || "",
          author: pr.author?.login || "",
        });
      }
    } else if (ev.__typename === "AssignedEvent" && ev.createdAt) {
      const login = (ev.assignee?.login || "").toLowerCase();
      if (!login || assigneeSet.has(login)) {
        if (!lastAssignedAt || ev.createdAt > lastAssignedAt) {
          lastAssignedAt = ev.createdAt;
        }
      }
    }
  }

  const claimComments = [];
  const releaseComments = [];
  let lastAssigneeCommentAt = "";

  for (const c of node.comments?.nodes || []) {
    if (!c) continue;
    const login = c.author?.login || "contributor";
    if (assigneeSet.has(login.toLowerCase()) && c.createdAt) {
      if (!lastAssigneeCommentAt || c.createdAt > lastAssigneeCommentAt) {
        lastAssigneeCommentAt = c.createdAt;
      }
    }
    if (self.IssuePulseAnalyzer.isReleaseComment(c.body, c.author)) {
      releaseComments.push({
        author: login,
        createdAt: c.createdAt,
        body: c.body || "",
      });
    } else if (self.IssuePulseAnalyzer.isClaimComment(c.body, c.author)) {
      claimComments.push({
        author: login,
        createdAt: c.createdAt,
        body: c.body || "",
        url: c.url || "",
      });
    }
  }

  const assigneeActivityAt =
    [lastAssigneeCommentAt, lastAssignedAt].filter(Boolean).sort().pop() || "";

  return self.IssuePulseAnalyzer.classifyIssue({
    state: (node.state || "OPEN").toLowerCase(),
    assignees,
    updatedAt: node.updatedAt || "",
    assigneeActivityAt,
    openPrs: Array.from(openPrsMap.values()),
    claimComments,
    releaseComments,
    staleDays,
    prStaleDays,
  });
}

async function analyzeIssueListViaGraphql({ owner, repo, issueNumbers, token, staleDays, prStaleDays }) {
  const results = {};
  const missingNumbers = [];

  for (const num of issueNumbers) {
    const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}#${num}`;
    const cached = issueCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      results[num] = cached.data;
    } else {
      missingNumbers.push(num);
    }
  }

  for (let i = 0; i < missingNumbers.length; i += GRAPHQL_BATCH_SIZE) {
    const batch = missingNumbers.slice(i, i + GRAPHQL_BATCH_SIZE);
    const query = buildGraphqlIssueBatchQuery(batch);
    const repoData = await githubGraphql(query, { owner, repo }, token);

    batch.forEach((num, idx) => {
      const node = repoData[`i${idx}`];
      if (!node) return;
      const classified = classifyGraphqlIssueNode(node, staleDays, prStaleDays);
      results[num] = classified;
      const cacheKey = `${owner.toLowerCase()}/${repo.toLowerCase()}#${num}`;
      issueCache.set(cacheKey, {
        data: classified,
        expiresAt: Date.now() + ISSUE_CACHE_TTL_MS,
      });
    });
  }

  return results;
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
            updatedAt: pr.updated_at || "",
            author: pr.user?.login || "",
          });
        }
      }
    }

    const claimsByIssue = new Map();
    const releasesByIssue = new Map();
    if (Array.isArray(comments)) {
      for (const c of comments) {
        const match = (c.issue_url || "").match(/\/issues\/(\d+)$/);
        if (!match) continue;
        const issueNum = Number(match[1]);

        if (self.IssuePulseAnalyzer.isReleaseComment(c.body, c.user)) {
          if (!releasesByIssue.has(issueNum)) releasesByIssue.set(issueNum, []);
          releasesByIssue.get(issueNum).push({
            author: c.user?.login || "contributor",
            createdAt: c.created_at,
            body: c.body || "",
          });
          continue;
        }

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
          state: item.state || "open",
          assignees: Array.isArray(item.assignees) ? item.assignees.map((a) => a.login) : [],
          updatedAt: item.updated_at || "",
        });
      }
    }

    const snapshot = { prsByIssue, claimsByIssue, releasesByIssue, issueMetaByNumber };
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
  const { token, staleDays, prStaleDays, enabled } = await getSettings();
  if (!enabled) return { disabled: true, results: {} };

  if (token && issueNumbers.length > 0) {
    try {
      const results = await analyzeIssueListViaGraphql({
        owner,
        repo,
        issueNumbers,
        token,
        staleDays,
        prStaleDays,
      });
      if (Object.keys(results).length > 0) {
        return { disabled: false, results, source: "graphql" };
      }
    } catch (err) {
      // Fall back to REST snapshot unless the token itself is invalid/rate-limited
      if (/token is invalid|rate limit/i.test(err?.message || "")) {
        throw err;
      }
      console.warn("[IssuePulse] GraphQL fallback to REST:", err?.message || err);
    }
  }

  const snapshot = await fetchRepoSnapshot(owner, repo, token);
  const results = {};

  for (const num of issueNumbers) {
    const meta = snapshot.issueMetaByNumber.get(num);
    const assignees = meta?.assignees?.length ? meta.assignees : domAssignees[num] || [];
    const updatedAt = meta?.updatedAt || "";
    const openPrs = snapshot.prsByIssue.get(num) || [];
    const claimComments = snapshot.claimsByIssue.get(num) || [];
    const releaseComments = snapshot.releasesByIssue.get(num) || [];

    results[num] = self.IssuePulseAnalyzer.classifyIssue({
      state: meta?.state || "open",
      assignees,
      updatedAt,
      openPrs,
      claimComments,
      releaseComments,
      staleDays,
      prStaleDays,
    });
  }

  return { disabled: false, results, source: "rest" };
}

async function analyzeIssueDetail({ owner, repo, issueNumber }) {
  const { token, staleDays, prStaleDays, enabled } = await getSettings();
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
    const assignees = Array.isArray(issueData.assignees)
      ? issueData.assignees.map((a) => a.login)
      : [];
    const assigneeSet = new Set(assignees.map((a) => a.toLowerCase()));
    let lastAssignedAt = "";

    // Timeline cross-referenced / connected open PRs + assignment timestamps
    if (Array.isArray(timeline)) {
      for (const ev of timeline) {
        if (ev.event === "cross-referenced" || ev.event === "connected") {
          const src = ev.source?.issue || ev.subject;
          if (src && (src.pull_request || ev.event === "connected") && src.state === "open") {
            openPrsMap.set(src.number, {
              number: src.number,
              title: src.title || "",
              url: src.html_url,
              draft: Boolean(src.draft),
              updatedAt: src.updated_at || "",
              author: src.user?.login || "",
            });
          }
        } else if (ev.event === "assigned" && ev.created_at) {
          const login = (ev.assignee?.login || "").toLowerCase();
          if (!login || assigneeSet.has(login)) {
            if (!lastAssignedAt || ev.created_at > lastAssignedAt) {
              lastAssignedAt = ev.created_at;
            }
          }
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
    const releaseComments = [];
    let lastAssigneeCommentAt = "";

    if (Array.isArray(comments)) {
      for (const c of comments) {
        const login = c.user?.login || "contributor";
        if (assigneeSet.has(login.toLowerCase()) && c.created_at) {
          if (!lastAssigneeCommentAt || c.created_at > lastAssigneeCommentAt) {
            lastAssigneeCommentAt = c.created_at;
          }
        }

        if (self.IssuePulseAnalyzer.isReleaseComment(c.body, c.user)) {
          releaseComments.push({
            author: login,
            createdAt: c.created_at,
            body: c.body || "",
          });
          continue;
        }

        if (!self.IssuePulseAnalyzer.isClaimComment(c.body, c.user)) continue;
        claimComments.push({
          author: login,
          createdAt: c.created_at,
          body: c.body || "",
          url: c.html_url || "",
        });
      }
    }

    const assigneeActivityAt =
      [lastAssigneeCommentAt, lastAssignedAt].filter(Boolean).sort().pop() || "";

    const result = self.IssuePulseAnalyzer.classifyIssue({
      state: issueData.state || "open",
      assignees,
      updatedAt: issueData.updated_at || "",
      assigneeActivityAt,
      openPrs: Array.from(openPrsMap.values()),
      claimComments,
      releaseComments,
      staleDays,
      prStaleDays,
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

async function testGithubToken(token) {
  const clean = (token || "").trim();
  if (!clean) {
    const rate = await githubFetchJson("https://api.github.com/rate_limit", "");
    return {
      ok: true,
      anonymous: true,
      remaining: rate?.resources?.core?.remaining,
      limit: rate?.resources?.core?.limit,
    };
  }
  const user = await githubFetchJson("https://api.github.com/user", clean);
  return {
    ok: true,
    anonymous: false,
    login: user?.login || "",
  };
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

  if (message?.action === "TEST_TOKEN") {
    testGithubToken(message.token)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message || "Token check failed" }));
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
