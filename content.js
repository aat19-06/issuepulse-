(() => {
  if (window.__issuePulseLoaded) return;
  window.__issuePulseLoaded = true;

  const STYLE_ID = "issuepulse-styles";
  let currentUrl = location.href;
  let scanTimer = null;
  let activeFilter = "all";
  let scanSeq = 0;

  chrome.storage.local.get(["listFilter"]).then((stored) => {
    if (typeof stored.listFilter === "string") {
      activeFilter = stored.listFilter;
    }
  });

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
        cursor: pointer;
        font-family: inherit;
      }
      .issuepulse-pill:hover {
        filter: brightness(1.12);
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
      .issuepulse-pr_stale {
        background: rgba(245, 158, 11, 0.14);
        color: #f59e0b;
        border-color: rgba(167, 139, 250, 0.45);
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
      .issuepulse-closed {
        background: rgba(148, 163, 184, 0.14);
        color: #94a3b8;
        border-color: rgba(148, 163, 184, 0.35);
      }
      .issuepulse-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px;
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
        gap: 6px;
      }
      .issuepulse-brand {
        font-weight: 700;
        color: #10b981;
        margin-right: 4px;
      }
      .issuepulse-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 9px;
        border-radius: 999px;
        border: 1px solid var(--borderColor-default, #30363d);
        background: transparent;
        color: inherit;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        opacity: 0.82;
        transition: background 0.15s, border-color 0.15s, opacity 0.15s;
      }
      .issuepulse-chip:hover {
        opacity: 1;
        background: rgba(110, 118, 129, 0.14);
      }
      .issuepulse-chip.active {
        opacity: 1;
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.5);
        color: #10b981;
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
      .issuepulse-banner-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }
      .issuepulse-banner-link {
        font-size: 12px;
        font-weight: 600;
        text-decoration: underline;
      }
      .issuepulse-action-btn {
        padding: 4px 9px;
        border-radius: 6px;
        border: 1px solid var(--borderColor-default, #30363d);
        background: var(--bgColor-default, rgba(110, 118, 129, 0.12));
        color: inherit;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
      }
      .issuepulse-action-btn:hover {
        background: rgba(110, 118, 129, 0.22);
      }
      .issuepulse-popover {
        position: fixed;
        z-index: 99999;
        width: 310px;
        max-width: calc(100vw - 24px);
        padding: 12px;
        border-radius: 10px;
        border: 1px solid var(--borderColor-default, #30363d);
        background: var(--bgColor-default, #0f172a);
        color: var(--fgColor-default, #f8fafc);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.35);
        font-size: 12.5px;
        line-height: 1.45;
      }
      .issuepulse-popover-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
      }
      .issuepulse-popover-close {
        border: none;
        background: transparent;
        color: inherit;
        opacity: 0.7;
        cursor: pointer;
        font-size: 14px;
        padding: 2px 4px;
      }
      .issuepulse-popover-close:hover {
        opacity: 1;
      }
      .issuepulse-popover-title {
        font-weight: 600;
        margin-bottom: 6px;
        word-break: break-word;
      }
      .issuepulse-popover-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 8px;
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

  function closePopover() {
    document.querySelectorAll(".issuepulse-popover").forEach((el) => el.remove());
  }

  function clearInjectedUi() {
    closePopover();
    document
      .querySelectorAll(".issuepulse-pill, .issuepulse-bar, .issuepulse-banner")
      .forEach((el) => el.remove());
    document.querySelectorAll("[data-issuepulse-done]").forEach((el) => {
      delete el.dataset.issuepulseDone;
    });
    document.querySelectorAll(".issuepulse-hidden-row").forEach((el) => {
      el.classList.remove("issuepulse-hidden-row");
    });
  }

  function buildPingMessage(result) {
    const handle = result.claimer ? `@${result.claimer}` : "there";
    if (result.status === "pr_stale" && result.pr?.number) {
      return `Hi ${handle}, is PR #${result.pr.number} still actively being worked on? If not, I'd be happy to help finish or pick it up!`;
    }
    return `Hi ${handle}, are you still actively working on this issue? If not, I'd love to pick it up!`;
  }

  function createCopyPingButton(result) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "issuepulse-action-btn";
    btn.textContent = "Copy ping";
    btn.title = "Copy a polite message asking if this claim is still active";
    btn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(buildPingMessage(result));
        btn.textContent = "Copied ✓";
        setTimeout(() => {
          btn.textContent = "Copy ping";
        }, 2000);
      } catch {
        btn.textContent = "Copy failed";
      }
    });
    return btn;
  }

  function openPillPopover(pill, result) {
    closePopover();
    const pop = document.createElement("div");
    pop.className = "issuepulse-popover";

    const head = document.createElement("div");
    head.className = "issuepulse-popover-head";

    const badge = document.createElement("span");
    badge.className = `issuepulse-pill issuepulse-${result.status}`;
    badge.style.marginLeft = "0";
    badge.style.cursor = "default";
    badge.textContent = result.label;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "issuepulse-popover-close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", "Close");
    closeBtn.addEventListener("click", closePopover);

    head.append(badge, closeBtn);
    pop.appendChild(head);

    const summary = document.createElement("div");
    summary.textContent = result.summary;
    pop.appendChild(summary);

    if (result.pr?.title) {
      const prTitle = document.createElement("div");
      prTitle.className = "issuepulse-popover-title issuepulse-muted";
      prTitle.style.marginTop = "6px";
      prTitle.textContent = result.pr.title;
      pop.appendChild(prTitle);
    }

    const hasLink = Boolean(result.linkUrl && result.linkText);
    const canPing = result.status === "stale_claim" || result.status === "pr_stale";

    if (hasLink || canPing) {
      const foot = document.createElement("div");
      foot.className = "issuepulse-popover-foot";

      if (hasLink) {
        const link = document.createElement("a");
        link.className = "issuepulse-banner-link";
        link.href = result.linkUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = `${result.linkText} ↗`;
        foot.appendChild(link);
      } else {
        foot.appendChild(document.createElement("span"));
      }

      if (canPing) {
        foot.appendChild(createCopyPingButton(result));
      }

      pop.appendChild(foot);
    }

    document.body.appendChild(pop);

    const rect = pill.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const top = Math.min(window.innerHeight - popRect.height - 12, rect.bottom + 6);
    const left = Math.min(window.innerWidth - popRect.width - 12, Math.max(12, rect.left));
    pop.style.top = `${Math.max(12, top)}px`;
    pop.style.left = `${left}px`;
  }

  document.addEventListener("click", (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    if (target.closest(".issuepulse-popover, .issuepulse-pill")) return;
    closePopover();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closePopover();
  });

  function findIssueListEntries(owner, repo) {
    const escapedOwner = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedRepo = repo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pathRe = new RegExp(`^/${escapedOwner}/${escapedRepo}/issues/(\\d+)$`, "i");

    const byNumber = new Map();
    const links = document.querySelectorAll('a[href*="/issues/"]');

    links.forEach((link) => {
      if (link.closest(".issuepulse-bar, .issuepulse-banner, .issuepulse-popover")) return;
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

  function createPill(result, interactive = true) {
    const pill = document.createElement(interactive ? "button" : "span");
    if (interactive) pill.type = "button";
    pill.className = `issuepulse-pill issuepulse-${result.status}`;
    pill.textContent = result.label;
    pill.title = `${result.summary}${interactive ? " (click for details)" : ""}`;
    if (interactive) {
      pill.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPillPopover(pill, result);
      });
    }
    return pill;
  }

  function matchesFilter(status, filter) {
    if (!status || filter === "all") return true;
    if (filter === "open_to_grab") {
      return status === "available" || status === "stale_claim" || status === "pr_stale";
    }
    if (filter === "available") return status === "available";
    if (filter === "stale") return status === "stale_claim" || status === "pr_stale";
    if (filter === "pr_open") return status === "pr_open" || status === "pr_stale";
    if (filter === "claimed") return status === "comment_claimed" || status === "assigned";
    return true;
  }

  function applyRowVisibility(entries, results) {
    entries.forEach(({ row, issueNumber }) => {
      if (!row) return;
      const res = results[issueNumber];
      const visible = !res || matchesFilter(res.status, activeFilter);
      row.classList.toggle("issuepulse-hidden-row", !visible);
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
      pr_stale: 0,
      stale_claim: 0,
    };

    entries.forEach(({ issueNumber }) => {
      const status = results[issueNumber]?.status;
      if (status && status in counts) counts[status] += 1;
    });

    const staleCount = counts.stale_claim + counts.pr_stale;
    const claimedCount = counts.comment_claimed + counts.assigned;
    const prCount = counts.pr_open + counts.pr_stale;
    const openToGrabCount = counts.available + staleCount;

    const chips = [
      { id: "all", label: `All (${entries.length})` },
      { id: "open_to_grab", label: `Open to grab (${openToGrabCount})` },
      { id: "available", label: `Available (${counts.available})` },
      { id: "stale", label: `Stale (${staleCount})` },
      { id: "pr_open", label: `PR (${prCount})` },
      { id: "claimed", label: `Claimed (${claimedCount})` },
    ];

    const chipButtons = [];
    chips.forEach(({ id, label }) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = `issuepulse-chip${activeFilter === id ? " active" : ""}`;
      chip.textContent = label;
      chip.addEventListener("click", () => {
        activeFilter = activeFilter === id && id !== "all" ? "all" : id;
        chrome.storage.local.set({ listFilter: activeFilter });
        chipButtons.forEach((btn, idx) => {
          btn.classList.toggle("active", chips[idx].id === activeFilter);
        });
        applyRowVisibility(entries, results);
      });
      chipButtons.push(chip);
      left.appendChild(chip);
    });

    bar.appendChild(left);
    insertSummaryBarElement(entries, bar);
  }

  async function processIssueList(owner, repo, seq, runUrl) {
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

    if (seq !== scanSeq || location.href !== runUrl) return;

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
      link.dataset.issuepulseDone = "1";
      const res = results[issueNumber];
      if (!res) return;

      const existingPill = link.parentElement?.querySelector(
        `.issuepulse-pill[data-issue="${issueNumber}"]`
      );
      if (existingPill) existingPill.remove();

      const pill = createPill(res, true);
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
      const pill = createPill(result, false);
      pill.style.marginLeft = "0";
      const summary = document.createElement("span");
      summary.textContent = result.summary;
      left.append(pill, summary);
      banner.appendChild(left);

      const hasLink = Boolean(result.linkUrl && result.linkText);
      const canPing = result.status === "stale_claim" || result.status === "pr_stale";
      if (hasLink || canPing) {
        const actions = document.createElement("div");
        actions.className = "issuepulse-banner-actions";
        if (canPing) {
          actions.appendChild(createCopyPingButton(result));
        }
        if (hasLink) {
          const actionLink = document.createElement("a");
          actionLink.className = "issuepulse-banner-link";
          actionLink.href = result.linkUrl;
          actionLink.target = "_blank";
          actionLink.rel = "noopener noreferrer";
          actionLink.textContent = `${result.linkText} ↗`;
          actions.appendChild(actionLink);
        }
        banner.appendChild(actions);
      }
    }

    if (anchor.tagName === "MAIN") {
      anchor.prepend(banner);
    } else {
      anchor.insertAdjacentElement("afterend", banner);
    }
  }

  async function processIssueDetail(owner, repo, issueNumber, seq, runUrl) {
    renderDetailBanner(null, "", true);

    const response = await chrome.runtime.sendMessage({
      action: "ANALYZE_ISSUE_DETAIL",
      owner,
      repo,
      issueNumber,
    });

    if (seq !== scanSeq || location.href !== runUrl) return;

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
    const seq = ++scanSeq;
    const runUrl = location.href;
    const target = window.IssuePulseAnalyzer?.parseGitHubIssuesUrl(runUrl);
    if (!target) {
      clearInjectedUi();
      return;
    }

    ensureStyles();
    try {
      if (target.type === "list") {
        await processIssueList(target.owner, target.repo, seq, runUrl);
      } else if (target.type === "detail") {
        await processIssueDetail(target.owner, target.repo, target.issueNumber, seq, runUrl);
      }
    } catch (err) {
      if (seq !== scanSeq || location.href !== runUrl) return;
      console.warn("[IssuePulse]", err);
      if (target.type === "list") {
        renderSummaryBar([], {}, err?.message || "Extension error — try reloading the tab");
      } else {
        renderDetailBanner(null, err?.message || "Extension error — try reloading the tab");
      }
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
      scheduleRun(350);
      return;
    }
    const target = window.IssuePulseAnalyzer?.parseGitHubIssuesUrl(location.href);
    if (!target) return;

    if (target.type === "list") {
      const entries = findIssueListEntries(target.owner, target.repo);
      const hasUnprocessed = entries.some((e) => !e.link.dataset.issuepulseDone);
      if (entries.length > 0 && hasUnprocessed) {
        scheduleRun(400);
      }
    } else if (target.type === "detail" && !document.querySelector(".issuepulse-banner")) {
      scheduleRun(400);
    }
  });

  observer.observe(document.body, { childList: true, subtree: true });

  chrome.storage.onChanged.addListener((changes) => {
    if (
      changes.enabled ||
      changes.staleDays ||
      changes.prStaleDays ||
      changes.githubToken ||
      changes.cacheClearedAt
    ) {
      clearInjectedUi();
      scheduleRun(150);
    }
  });

  scheduleRun(300);
})();
