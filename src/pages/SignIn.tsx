import { useState } from "react";
import { api } from "../lib/api";

export function SignIn() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (mode === "in") await api.signIn(email, password);
      else {
        const r = await api.signUp(email, password);
        if (r.needsConfirm) setMsg({ error: false, text: "Check your email and tap the confirmation link, then sign in." });
      }
    } catch (err) {
      setMsg({ error: true, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main id="main" className="signin">
      <span className="orb big" aria-hidden="true" />
      <h1 className="hero-title">Save<span className="grad">Stash</span></h1>
      <p className="muted">Your saved Instagram posts, sorted into topics you can actually find again.</p>
      <form onSubmit={submit} className="card form">
        <h2>{mode === "in" ? "Sign in" : "Create your account"}</h2>
        <label htmlFor="email">Email</label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="pw">Password</label>
        <input id="pw" type="password" autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={8} required
          value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pw-hint" />
        <p id="pw-hint" className="muted small">At least 8 characters. This is your SaveStash password, not your Instagram one.</p>
        {msg && <p role="alert" className={msg.error ? "error" : "ok"}>{msg.text}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}</button>
        <button className="link-btn" type="button" onClick={() => { setMode(mode === "in" ? "up" : "in"); setMsg(null); }}>
          {mode === "in" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </form>
    </main>
  );
}
