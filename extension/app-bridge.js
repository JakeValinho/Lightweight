// Runs on the Lightweight web app. Supabase-js keeps the session in
// localStorage (sb-<ref>-auth-token); we hand it to the extension so the
// LinkedIn sidebar can talk to your database as you. Re-grabs every minute
// so token rotations while the app is open stay in sync.
function grabSession() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("sb-") || !key.endsWith("-auth-token")) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const value = JSON.parse(raw);
      if (value && value.access_token && value.refresh_token) {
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
  } catch {
    // extension context invalidated (reloaded) or malformed JSON — ignore
  }
}

grabSession();
setInterval(grabSession, 60_000);
