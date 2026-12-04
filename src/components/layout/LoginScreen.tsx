import React, { useState } from "react";
import { signIn, resetPassword } from "../../state/cloud.ts";

// Shown instead of the app in cloud mode until a user with a users/{uid} role document signs in.
// Accounts are created by an admin in the Firebase console (no self sign-up).
export const LoginScreen: React.FC<{ message?: string }> = ({ message }) => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(message ?? "");
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await signIn(email.trim(), password);
    } catch (err: any) {
      const code = err?.code ?? "";
      setError(
        code === "auth/invalid-credential" || code === "auth/invalid-email"
          ? "Courriel ou mot de passe invalide."
          : code === "auth/too-many-requests"
            ? "Trop de tentatives. Réessayez dans quelques minutes ou utilisez « Mot de passe oublié »."
            : code === "auth/network-request-failed"
              ? "Connexion au serveur impossible. Vérifiez votre connexion Internet."
              : `Connexion impossible (${code || "erreur inconnue"}).`
      );
      setBusy(false);
    }
  };

  const onReset = async () => {
    if (!email.trim()) {
      setError("Entrez votre courriel pour recevoir le lien de réinitialisation.");
      return;
    }
    try {
      await resetPassword(email.trim());
    } catch {
      // Same message either way: don't reveal whether an account exists for this address.
    }
    setError("");
    setInfo("Si un compte existe pour ce courriel, un lien de réinitialisation a été envoyé.");
  };

  return (
    <main className="login-screen">
      <form className="login-card" onSubmit={onSubmit}>
        <img src={`${(import.meta as any).env?.BASE_URL ?? "/"}logo.png`} alt="" className="login-logo" />
        <h1>Services communautaires</h1>
        <div className="form-group">
          <label htmlFor="login-email">Courriel</label>
          <input id="login-email" className="form-input" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <div className="form-group">
          <label htmlFor="login-password">Mot de passe</label>
          <input
            id="login-password"
            className="form-input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </div>
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        {info && <p role="status">{info}</p>}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Connexion…" : "Se connecter"}
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onReset}>
          Mot de passe oublié
        </button>
      </form>
    </main>
  );
};
