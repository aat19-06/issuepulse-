const enabledToggle = document.getElementById("enabledToggle");
const staleDaysInput = document.getElementById("staleDaysInput");
const tokenInput = document.getElementById("tokenInput");
const saveBtn = document.getElementById("saveBtn");
const clearCacheBtn = document.getElementById("clearCacheBtn");
const statusMsg = document.getElementById("statusMsg");
const rateLimitText = document.getElementById("rateLimitText");

function showStatus(msg) {
  statusMsg.textContent = msg;
  setTimeout(() => {
    if (statusMsg.textContent === msg) {
      statusMsg.textContent = "";
    }
  }, 2500);
}

function renderRateLimit(rateLimit) {
  if (!rateLimit || typeof rateLimit.remaining !== "number") return;
  rateLimitText.textContent = `GitHub API quota: ${rateLimit.remaining} / ${rateLimit.limit} remaining`;
}

async function init() {
  const stored = await chrome.storage.local.get([
    "enabled",
    "staleDays",
    "githubToken",
    "rateLimit",
  ]);
  enabledToggle.checked = stored.enabled !== false;
  staleDaysInput.value = Number(stored.staleDays) > 0 ? Number(stored.staleDays) : 14;
  if (stored.githubToken) tokenInput.value = stored.githubToken;
  renderRateLimit(stored.rateLimit);
}

enabledToggle.addEventListener("change", async () => {
  await chrome.storage.local.set({ enabled: enabledToggle.checked });
  showStatus(enabledToggle.checked ? "IssuePulse enabled" : "IssuePulse paused");
});

saveBtn.addEventListener("click", async () => {
  const staleDays = Math.max(1, Math.min(180, Number(staleDaysInput.value) || 14));
  staleDaysInput.value = staleDays;
  await chrome.storage.local.set({
    staleDays,
    githubToken: tokenInput.value.trim(),
  });
  await chrome.runtime.sendMessage({ action: "CLEAR_CACHE" });
  showStatus("Settings saved!");
});

clearCacheBtn.addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ action: "CLEAR_CACHE" });
  showStatus("Cache cleared — reload GitHub page");
});

init();
