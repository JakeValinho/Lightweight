const { APP_URL } = globalThis.LW_CONFIG;

async function init() {
  const statusEl = document.getElementById("status");
  const bodyEl = document.getElementById("body");
  const res = await chrome.runtime.sendMessage({ type: "status" });

  if (res?.connected) {
    statusEl.innerHTML = `<span class="pill ok">connected</span> <span class="muted">${res.email ?? ""}</span>`;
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
      <p>Open Lightweight while signed in — the extension picks up your session automatically.</p>
      <a class="button" href="${APP_URL}" target="_blank">Open Lightweight</a>`;
  }
}

void init();
