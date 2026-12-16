import { useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import { auth } from "../../lib/auth";
import { errorMessage } from "../../lib/errors";
import { useAuthState } from "../../lib/hooks";
import { queryClient } from "../../lib/queryClient";
import { Button, Card, Notice, TextField } from "../../ui";

export function LoginPage() {
  const state = useAuthState();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "authed") return <Navigate to="/" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      queryClient.clear();
      await auth.login(username.trim(), password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 p-4">
      <h1 className="text-center text-3xl font-bold">nomi</h1>
      <Card>
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <TextField
            label="Kullanıcı adı"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
          <TextField
            label="Parola"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" variant="primary" block disabled={busy || !username || !password}>
            {busy ? "Giriş yapılıyor…" : "Giriş yap"}
          </Button>
        </form>
      </Card>
    </div>
  );
}
