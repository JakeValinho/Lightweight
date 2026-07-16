const { APP_URL } = globalThis.LW_CONFIG;

function ago(ms) {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

async function init() {
  const statusEl = document.getElementById("status");
  const bodyEl = document.getElementById("body");
  const res = await chrome.runtime.sendMessage({ type: "status" });

  if (res?.connected) {
    statusEl.innerHTML = `<span class="pill ok">connected</span> <span class="muted">${res.email ?? ""}${res.capturedAt ? ` · session grabbed ${ago(res.capturedAt)}` : ""}</span>`;
    bodyEl.innerHTML = `
      <p>Browse <b>linkedin.com</b> and the Lightweight panel appears bottom-right:</p>
      <ol>
        <li>On any profile — see your notes, last spoke, and add/update the person.</li>
        <li>Anywhere on LinkedIn — <b>Sync connections</b> pulls your network and shows job changes to apply.</li>
      </ol>
      <a class="button" href="${APP_URL}" target="_blank">Open Lightweight</a>`;
  } else {
    statusEl.innerHTML = `<span class="pill bad">not connected</span>`;
    bodyEl.innerHTML = `
      <p>The extension gets your session from an <b>open Lightweight tab</b>. To connect:</p>
      <ol>
        <li>Open Lightweight and sign in.</li>
        <li><b>Refresh that tab</b> — a tab opened before the extension was
            installed or reloaded isn't bridged until it reloads.</li>
        <li>Come back here and hit “Check again”.</li>
      </ol>
      <p class="muted">The tab's DevTools console logs a
      “[Lightweight extension] session captured” line when the handoff works.</p>
      <a class="button" href="${APP_URL}" target="_blank">Open Lightweight</a>
      <a class="button" href="#" id="recheck" style="background:#475569">Check again</a>`;
    document.getElementById("recheck").addEventListener("click", (e) => {
      e.preventDefault();
      void init();
    });
  }
}

void init();
