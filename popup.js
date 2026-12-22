const enabledToggle = document.getElementById("enabledToggle");
const staleDaysInput = document.getElementById("staleDaysInput");
const prStaleDaysInput = document.getElementById("prStaleDaysInput");
const tokenInput = document.getElementById("tokenInput");
const testTokenBtn = document.getElementById("testTokenBtn");
const saveBtn = document.getElementById("saveBtn");
const clearCacheBtn = document.getElementById("clearCacheBtn");
const statusMsg = document.getElementById("statusMsg");
const rateLimitText = document.getElementById("rateLimitText");

function showStatus(msg, isError = false) {
  statusMsg.textContent = msg;
  statusMsg.classList.toggle("is-error", isError);
  setTimeout(() => {
    if (statusMsg.textContent === msg) {
      statusMsg.textContent = "";
      statusMsg.classList.remove("is-error");
    }
  }, 3000);
}

function formatResetCountdown(resetAt) {
  if (!resetAt) return "";
  const diffMs = resetAt - Date.now();
  if (diffMs <= 0) return " · resetting now";
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return ` · resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  return ` · resets in ${hrs}h ${rem}m`;
}

function renderRateLimit(rateLimit) {
  if (!rateLimit || typeof rateLimit.remaining !== "number") return;
  const resetInfo = formatResetCountdown(rateLimit.resetAt);
  rateLimitText.textContent = `GitHub API quota: ${rateLimit.remaining} / ${rateLimit.limit} remaining${resetInfo}`;
}

async function init() {
  const stored = await chrome.storage.local.get([
    "enabled",
    "staleDays",
    "prStaleDays",
    "githubToken",
    "rateLimit",
  ]);
  enabledToggle.checked = stored.enabled !== false;
  staleDaysInput.value = Number(stored.staleDays) > 0 ? Number(stored.staleDays) : 14;
  prStaleDaysInput.value = Number(stored.prStaleDays) > 0 ? Number(stored.prStaleDays) : 30;
  if (stored.githubToken) tokenInput.value = stored.githubToken;
  renderRateLimit(stored.rateLimit);
}

enabledToggle.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: enabledToggle.checked });
  showStatus(enabledToggle.checked ? "IssuePulse enabled" : "IssuePulse paused");
});

testTokenBtn.addEventListener("click", async () => {
  const token = tokenInput.value.trim();
  showStatus("Checking GitHub API...");
  const res = await chrome.runtime.sendMessage({ action: "TEST_TOKEN", token });
  const stored = await chrome.storage.local.get(["rateLimit"]);
  renderRateLimit(stored.rateLimit);

  if (!res?.ok) {
    showStatus(res?.error || "Token verification failed", true);
    return;
  }
  if (res.anonymous) {
    showStatus(`Anonymous mode OK (${res.remaining ?? "?"}/${res.limit ?? 60})`);
    return;
  }
  showStatus(`Verified as @${res.login || "authenticated"}`);
});

saveBtn.addEventListener("click", async () => {
  const staleDays = Math.max(1, Math.min(180, Number(staleDaysInput.value) || 14));
  const prStaleDays = Math.max(1, Math.min(365, Number(prStaleDaysInput.value) || 30));
  staleDaysInput.value = staleDays;
  prStaleDaysInput.value = prStaleDays;

  await chrome.storage.local.set({
    staleDays,
    prStaleDays,
    githubToken: tokenInput.value.trim(),
  });
  await chrome.runtime.sendMessage({ action: "CLEAR_CACHE" });
  showStatus("Settings saved & refreshing open tabs!");
});

clearCacheBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ action: "CLEAR_CACHE" });
  await chrome.storage.local.set({ cacheClearedAt: Date.now() });
  showStatus("Cache cleared — re-scanning active tabs");
});

init();
