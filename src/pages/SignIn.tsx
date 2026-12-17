import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { forgetAccount, rememberEmail, rememberedAccount } from "../lib/account";
import { api } from "../lib/api";

type Mode = "in" | "up" | "reset";

export function SignIn({ resetLinkFailed = false }: { resetLinkFailed?: boolean }) {
  const remembered = rememberedAccount();
  const [mode, setMode] = useState<Mode>(remembered?.email ? "in" : "up");
  const [chooseOther, setChooseOther] = useState(false);
  const [email, setEmail] = useState(remembered?.email ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(
    resetLinkFailed ? { error: true, text: "That reset link has expired or was opened in a different browser. Ask for a new one below." } : null,
  );
  const pwRef = useRef<HTMLInputElement>(null);
  const showCard = !!remembered?.email && !chooseOther && mode === "in";

  useEffect(() => { if (showCard) pwRef.current?.focus(); }, [showCard]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      if (mode === "reset") {
        await api.sendPasswordReset(email);
        setMsg({ error: false, text: `If there's a Pockt account for ${email}, we've emailed it a link. Open the link on this device, in this browser.` });
      } else if (mode === "in") {
        await api.signIn(email, password);
        rememberEmail(email);
      } else {
        const r = await api.signUp(email, password);
        rememberEmail(email);
        if (r.needsConfirm) setMsg({ error: false, text: "Check your email and tap the confirmation link, then sign in." });
      }
    } catch (err) {
      setMsg({ error: true, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  function switchTo(m: Mode) { setMode(m); setMsg(null); }

  const title = mode === "reset" ? "Reset your password" : mode === "in" ? (showCard ? "Welcome back" : "Sign in") : "Create your account";

  return (
    <main id="main" className="signin">
      <span className="orb big" aria-hidden="true" />
      <h1 className="hero-title">Pock<span className="grad">t</span></h1>
      <p className="muted">Your saved Instagram posts, sorted by topic and date, ready when you need them.</p>

      <form onSubmit={submit} className="card form">
        <h2>{title}</h2>

        {showCard ? (
          <div className="account-card">
            {remembered!.pic
              ? <img src={remembered!.pic} alt="" className="account-pic" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} />
              : <span className="account-pic initial" aria-hidden="true">{(remembered!.instagram ?? remembered!.email ?? "?")[0].toUpperCase()}</span>}
            <span className="account-text">
              <b>Continue as {remembered!.instagram ? `@${remembered!.instagram}` : remembered!.email}</b>
              {remembered!.instagram && <span className="muted small">{remembered!.email}</span>}
            </span>
          </div>
        ) : (
          <>
            <label htmlFor="email">Email</label>
            <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)}
              aria-describedby="email-hint" />
            <p id="email-hint" className="muted small">Your email is your username.</p>
          </>
        )}

        {mode !== "reset" && (
          <>
            <label htmlFor="pw">Password</label>
            <PasswordInput id="pw" inputRef={pwRef} value={password} onChange={setPassword}
              autoComplete={mode === "in" ? "current-password" : "new-password"} describedBy="pw-hint" />
            <p id="pw-hint" className="muted small">
              {mode === "up" ? "At least 8 characters. " : ""}This is your Pockt password, not your Instagram one.
            </p>
          </>
        )}

        {msg && <p role="alert" className={msg.error ? "error" : "ok"}>{msg.text}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>
          {busy ? "Please wait…" : mode === "reset" ? "Email me a reset link" : mode === "in" ? (showCard ? "Continue" : "Sign in") : "Create account"}
        </button>

        <div className="signin-links">
          {mode === "in" && <button className="link-btn" type="button" onClick={() => switchTo("reset")}>Forgot password?</button>}
          {showCard && (
            <button className="link-btn" type="button" onClick={() => { setChooseOther(true); setEmail(""); setPassword(""); forgetAccount(); }}>
              Not you? Use another account
            </button>
          )}
          {mode === "reset" && <button className="link-btn" type="button" onClick={() => switchTo("in")}>Back to sign in</button>}
          {mode !== "reset" && (
            <button className="link-btn" type="button" onClick={() => switchTo(mode === "in" ? "up" : "in")}>
              {mode === "in" ? "New here? Create an account" : "Already have an account? Sign in"}
            </button>
          )}
        </div>
      </form>
    </main>
  );
}

/** Password field with a show/hide button. */
export function PasswordInput({ id, value, onChange, autoComplete, describedBy, inputRef }: {
  id: string; value: string; onChange: (v: string) => void; autoComplete: string; describedBy?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="pw-field">
      <input id={id} ref={inputRef} type={shown ? "text" : "password"} autoComplete={autoComplete} minLength={8} required
        value={value} onChange={(e) => onChange(e.target.value)} aria-describedby={describedBy}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button type="button" className="pw-toggle" onClick={() => setShown(!shown)} aria-pressed={shown}
        aria-label={shown ? "Hide password" : "Show password"} aria-controls={id}>
        <Icon name={shown ? "eyeOff" : "eye"} size={20} />
      </button>
    </div>
  );
}

/** Shown after opening a password-reset link. */
export function SetNewPassword({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      await api.setNewPassword(password);
      setMsg({ error: false, text: "Password changed." });
      setTimeout(onDone, 900);
    } catch (err) {
      setMsg({ error: true, text: err instanceof Error ? err.message : String(err) });
    } finally { setBusy(false); }
  }
  return (
    <main id="main" className="signin">
      <span className="orb big" aria-hidden="true" />
      <form onSubmit={submit} className="card form">
        <h2>Choose a new password</h2>
        <label htmlFor="npw">New password</label>
        <PasswordInput id="npw" value={password} onChange={setPassword} autoComplete="new-password" describedBy="npw-hint" />
        <p id="npw-hint" className="muted small">At least 8 characters.</p>
        {msg && <p role="alert" className={msg.error ? "error" : "ok"}>{msg.text}</p>}
        <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? "Please wait…" : "Save new password"}</button>
      </form>
    </main>
  );
}
