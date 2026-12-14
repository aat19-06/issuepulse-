(() => {
  if (window.__issuePulseLoaded) return;
  window.__issuePulseLoaded = true;

  const STYLE_ID = "issuepulse-styles";
  let currentUrl = location.href;
  let scanTimer = null;
  let hideTakenOnly = false;
  let isScanning = false;

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .issuepulse-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        margin-left: 8px;
        padding: 1px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        line-height: 18px;
        vertical-align: middle;
        border: 1px solid transparent;
        white-space: nowrap;
        text-decoration: none !important;
      }
      .issuepulse-available {
        background: rgba(16, 185, 129, 0.14);
        color: #10b981;
        border-color: rgba(16, 185, 129, 0.35);
      }
      .issuepulse-pr_open {
        background: rgba(139, 92, 246, 0.15);
        color: #a78bfa;
        border-color: rgba(139, 92, 246, 0.4);
      }
      .issuepulse-comment_claimed,
      .issuepulse-assigned {
        background: rgba(239, 68, 68, 0.14);
        color: #f87171;
        border-color: rgba(239, 68, 68, 0.35);
      }
      .issuepulse-stale_claim {
        background: rgba(245, 158, 11, 0.15);
        color: #fbbf24;
        border-color: rgba(245, 158, 11, 0.38);
      }
      .issuepulse-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding: 8px 12px;
        margin: 8px 0 10px;
        border-radius: 8px;
        border: 1px solid var(--borderColor-default, #30363d);
        background: var(--bgColor-muted, rgba(110, 118, 129, 0.08));
        font-size: 12px;
      }
      .issuepulse-bar-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .issuepulse-brand {
        font-weight: 700;
        color: #10b981;
      }
      .issuepulse-toggle-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        font-weight: 600;
      }
      .issuepulse-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding: 10px 14px;
        margin: 10px 0 14px;
        border-radius: 8px;
        border: 1px solid var(--borderColor-default, #30363d);
        background: var(--bgColor-muted, rgba(110, 118, 129, 0.08));
        font-size: 13px;
      }
      .issuepulse-banner-left {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
      }
      .issuepulse-banner-link {
        font-size: 12px;
        font-weight: 600;
        text-decoration: underline;
      }
      .issuepulse-hidden-row {
        display: none !important;
      }
      .issuepulse-error {
        color: #f87171;
        font-size: 12px;
      }
      .issuepulse-muted {
        opacity: 0.8;
      }
    `;
    document.head.appendChild(style);
  }

  function clearInjectedUi() {
    document
      .querySelectorAll(".issuepulse-pill, .issuepulse-bar, .issuepulse-banner")
      .forEach((el) => el.remove());
    document.querySelectorAll(".issuepulse-hidden-row").forEach((el) => {
      el.classList.remove("issuepulse-hidden-row");
    });
  }

  function findIssueListEntries(owner, repo) {
    const escapedOwner = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pathRe = new RegExp(`^/${escapedOwner}/${escapedRepo}/issues/(\\d+)$`, "i");

    const byNumber = new Map();
    const links = document.querySelectorAll('a[href*="/issues/"]');

    links.forEach((link) => {
      if (link.closest(".issuepulse-bar, .issuepulse-banner")) return;
      let parsed;
      try {
        parsed = new URL(link.href, location.origin);
      } catch {
        return;
      }
      if (parsed.hash) return;
      const m = parsed.pathname.match(pathRe);
      if (!m) return;

      const text = (link.textContent || "").trim();
      if (!text || /^#?\d+$/.test(text)) return;

      const issueNum = Number(m[1]);
      const existing = byNumber.get(issueNum);
      if (!existing || text.length > existing.text.length) {
        const row =
          link.closest('.js-issue-row, [role="listitem"], li, [data-testid*="issue"]') ||
          link.parentElement;
        byNumber.set(issueNum, { issueNumber: issueNum, link, row, text });
      }
    });

    return Array.from(byNumber.values());
  }

  function extractDomAssignees(row) {
    if (!row) return [];
    const names = [];
    row.querySelectorAll('a[href*="assignee"], img[alt^="@"]').forEach((el) => {
      const alt = el.getAttribute("alt") || "";
      if (alt.startsWith("@")) {
        names.push(alt.slice(1));
      }
    });
    return [...new Set(names)];
  }

  function createPill(result) {
    const pill = document.createElement("span");
    pill.className = `issuepulse-pill issuepulse-${result.status}`;
    pill.textContent = result.label;
    pill.title = result.summary;
    return pill;
  }

  function applyRowVisibility(entries, results) {
    entries.forEach(({ row, issueNumber }) => {
      if (!row) return;
      const res = results[issueNumber];
      const isTaken =
        res &&
        (res.status === "pr_open" || res.status === "assigned" || res.status === "comment_claimed");
      row.classList.toggle("issuepulse-hidden-row", hideTakenOnly && isTaken);
    });
  }

  function insertSummaryBarElement(entries, bar) {
    document.querySelectorAll(".issuepulse-bar").forEach((el) => el.remove());
    if (entries.length > 0 && entries[0].row?.parentElement?.parentElement) {
      const listContainer = entries[0].row.parentElement;
      listContainer.parentElement.insertBefore(bar, listContainer);
      return;
    }
    const main = document.querySelector("main") || document.body;
    main.prepend(bar);
  }

  function renderLoadingBar(entries) {
    const bar = document.createElement("div");
    bar.className = "issuepulse-bar";
    const left = document.createElement("div");
    left.className = "issuepulse-bar-left";
    const brand = document.createElement("span");
    brand.className = "issuepulse-brand";
    brand.textContent = "IssuePulse";
    const msg = document.createElement("span");
    msg.className = "issuepulse-muted";
    msg.textContent = `Checking ${entries.length} issue(s)...`;
    left.append(brand, msg);
    bar.appendChild(left);
    insertSummaryBarElement(entries, bar);
  }

  function renderSummaryBar(entries, results, errorMsg = "") {
    if (entries.length === 0 && !errorMsg) return;

    const bar = document.createElement("div");
    bar.className = "issuepulse-bar";

    const left = document.createElement("div");
    left.className = "issuepulse-bar-left";

    const brand = document.createElement("span");
    brand.className = "issuepulse-brand";
    brand.textContent = "IssuePulse";
    left.appendChild(brand);

    if (errorMsg) {
      const errEl = document.createElement("span");
      errEl.className = "issuepulse-error";
      errEl.textContent = errorMsg;
      left.appendChild(errEl);
      bar.appendChild(left);
      insertSummaryBarElement(entries, bar);
      return;
    }

    const counts = {
      available: 0,
      comment_claimed: 0,
      assigned: 0,
      pr_open: 0,
      stale_claim: 0,
    };

    entries.forEach(({ issueNumber }) => {
      const status = results[issueNumber]?.status;
      if (status && status in counts) counts[status] += 1;
    });

    const summary = document.createElement("span");
    summary.textContent = `${counts.available} Available · ${
      counts.comment_claimed + counts.assigned
    } Claimed · ${counts.pr_open} PR Open · ${counts.stale_claim} Stale`;
    left.appendChild(summary);

    const toggleLabel = document.createElement("label");
    toggleLabel.className = "issuepulse-toggle-label";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = hideTakenOnly;
    checkbox.addEventListener("change", () => {
      hideTakenOnly = checkbox.checked;
      applyRowVisibility(entries, results);
    });
    const toggleText = document.createElement("span");
    toggleText.textContent = "Hide taken";
    toggleLabel.append(checkbox, toggleText);

    bar.append(left, toggleLabel);
    insertSummaryBarElement(entries, bar);
  }

  async function processIssueList(owner, repo) {
    const entries = findIssueListEntries(owner, repo);
    if (entries.length === 0) return;

    renderLoadingBar(entries);

    const issueNumbers = entries.map((e) => e.issueNumber);
    const domAssignees = {};
    entries.forEach(({ issueNumber, row }) => {
      const names = extractDomAssignees(row);
      if (names.length > 0) domAssignees[issueNumber] = names;
    });

    const response = await chrome.runtime.sendMessage({
      action: "ANALYZE_ISSUE_LIST",
      owner,
      repo,
      issueNumbers,
      domAssignees,
    });

    if (response?.disabled) {
      clearInjectedUi();
      return;
    }

    if (response?.error) {
      renderSummaryBar(entries, {}, response.error);
      return;
    }

    const results = response?.results || {};
    entries.forEach(({ link, issueNumber }) => {
      const res = results[issueNumber];
      if (!res) return;

      const existingPill = link.parentElement?.querySelector(
        `.issuepulse-pill[data-issue="${issueNumber}"]`
      );
      if (existingPill) existingPill.remove();

      const pill = createPill(res);
      pill.dataset.issue = String(issueNumber);
      link.insertAdjacentElement("afterend", pill);
    });

    renderSummaryBar(entries, results);
    applyRowVisibility(entries, results);
  }

  function findDetailAnchor() {
    return (
      document.querySelector("#show_issue .gh-header-show") ||
      document.querySelector('[data-testid="issue-header"]') ||
      document.querySelector('h1[data-testid="issue-title"]')?.parentElement ||
      document.querySelector("main h1")?.parentElement ||
      document.querySelector("main")
    );
  }

  function renderDetailBanner(result, errorMsg = "", isLoading = false) {
    document.querySelectorAll(".issuepulse-banner").forEach((el) => el.remove());

    const anchor = findDetailAnchor();
    if (!anchor) return;

    const banner = document.createElement("div");
    banner.className = "issuepulse-banner";

    const left = document.createElement("div");
    left.className = "issuepulse-banner-left";

    const brand = document.createElement("span");
    brand.className = "issuepulse-brand";
    brand.textContent = "IssuePulse:";
    left.appendChild(brand);

    if (isLoading) {
      const msg = document.createElement("span");
      msg.className = "issuepulse-muted";
      msg.textContent = "Checking PRs, assignees, and comments...";
      left.appendChild(msg);
      banner.appendChild(left);
    } else if (errorMsg) {
      const errEl = document.createElement("span");
      errEl.className = "issuepulse-error";
      errEl.textContent = errorMsg;
      left.appendChild(errEl);
      banner.appendChild(left);
    } else if (result) {
      const pill = createPill(result);
      pill.style.marginLeft = "0";
      const summary = document.createElement("span");
      summary.textContent = result.summary;
      left.append(pill, summary);
      banner.appendChild(left);

      if (result.linkUrl && result.linkText) {
        const actionLink = document.createElement("a");
        actionLink.className = "issuepulse-banner-link";
        actionLink.href = result.linkUrl;
        actionLink.target = "_blank";
        actionLink.rel = "noopener noreferrer";
        actionLink.textContent = `${result.linkText} ↗`;
        banner.appendChild(actionLink);
      }
    }

    if (anchor.tagName === "MAIN") {
      anchor.prepend(banner);
    } else {
      anchor.insertAdjacentElement("afterend", banner);
    }
  }

  async function processIssueDetail(owner, repo, issueNumber) {
    renderDetailBanner(null, "", true);

    const response = await chrome.runtime.sendMessage({
      action: "ANALYZE_ISSUE_DETAIL",
      owner,
      repo,
      issueNumber,
    });

    if (response?.disabled) {
      clearInjectedUi();
      return;
    }
    if (response?.error) {
      renderDetailBanner(null, response.error);
      return;
    }
    if (response?.result) {
      renderDetailBanner(response.result);
    }
  }

  async function runCheck() {
    if (isScanning) return;
    const target = window.IssuePulseAnalyzer?.parseGitHubIssuesUrl(location.href);
    if (!target) {
      clearInjectedUi();
      return;
    }

    ensureStyles();
    isScanning = true;
    try {
      if (target.type === "list") {
        await processIssueList(target.owner, target.repo);
      } else if (target.type === "detail") {
        await processIssueDetail(target.owner, target.repo, target.issueNumber);
      }
    } catch (err) {
      console.warn("[IssuePulse]", err);
      if (target.type === "list") {
        renderSummaryBar([], {}, err?.message || "Extension error — try reloading the tab");
      } else {
        renderDetailBanner(null, err?.message || "Extension error — try reloading the tab");
      }
    } finally {
      isScanning = false;
    }
  }

  function scheduleRun(delay = 350) {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(runCheck, delay);
  }

  document.addEventListener("turbo:load", () => scheduleRun(250));
  window.addEventListener("popstate", () => scheduleRun(250));

  const observer = new MutationObserver(() => {
    if (location.href !== currentUrl) {
      currentUrl = location.href;
      clearInjectedUi();
      scheduleRun(400);
      return;
    }
    const target = window.IssuePulseAnalyzer?.parseGitHubIssuesUrl(location.href);
    if (target && !isScanning && !document.querySelector(".issuepulse-pill, .issuepulse-banner, .issuepulse-bar")) {
      scheduleRun(500);
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.enabled || changes.staleDays || changes.githubToken) {
      clearInjectedUi();
      scheduleRun(150);
    }
  });

  scheduleRun(300);
})();
