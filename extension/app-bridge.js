// Runs on the Lightweight web app (any localhost/127.0.0.1 port).
// Supabase-js keeps the session in localStorage (sb-<ref>-auth-token); we
// hand it to the extension so the LinkedIn sidebar can talk to your
// database as you. Re-grabs on focus and every 30s so token rotations
// while the app is open stay in sync.
//
// NOTE: content scripts only attach to tabs loaded AFTER the extension is
// installed/reloaded — if the popup says "not connected", refresh this tab.
function grabSession() {
  try {
    let found = false;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("sb-") || !key.endsWith("-auth-token")) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const value = JSON.parse(raw);
      if (value && value.access_token && value.refresh_token) {
        found = true;
        chrome.runtime.sendMessage({
          type: "session.capture",
          session: {
            access_token: value.access_token,
            refresh_token: value.refresh_token,
            expires_at: value.expires_at ?? 0,
            user: value.user ? { id: value.user.id, email: value.user.email } : null,
          },
        });
      }
    }
    console.info(
      found
        ? "[Lightweight extension] session captured — the LinkedIn panel is connected."
        : "[Lightweight extension] no Supabase session in this tab yet (are you signed in?).",
    );
  } catch (e) {
    // Most common cause: the extension was reloaded, invalidating this
    // content script. A refresh of this tab reconnects everything.
    console.info("[Lightweight extension] bridge inactive — refresh this tab.", e);
  }
}

grabSession();
window.addEventListener("focus", grabSession);
setInterval(grabSession, 30_000);
