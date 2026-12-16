import { MIN_PASSWORD_LENGTH, MeResponseSchema, SessionListResponseSchema, isValidTimeZone, type User } from "@nomi/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { auth } from "../../lib/auth";
import { describeUserAgent, formatLastActive } from "../../lib/device";
import { ApiError, errorMessage } from "../../lib/errors";
import { useNow } from "../../lib/hooks";
import { keys } from "../../lib/queryClient";
import { Button, Notice, TextField } from "../../ui";
import { SectionCard } from "./common";

function timeZoneOptions(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (k: string) => string[] };
  try {
    const list = intl.supportedValuesOf?.("timeZone");
    if (list && list.length > 0) return list;
  } catch {
    /* fall through */
  }
  return ["Europe/Istanbul", "Europe/London", "Europe/Berlin", "America/New_York", "Asia/Dubai", "UTC"];
}

export function AccountSection({ user }: { user: User }) {
  return (
    <>
      <ProfileCard user={user} />
      <PasswordCard user={user} />
      <SessionsCard user={user} />
    </>
  );
}

function ProfileCard({ user }: { user: User }) {
  const [tz, setTz] = useState(user.timezone);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const valid = isValidTimeZone(tz.trim());
  const changed = tz.trim() !== user.timezone;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!valid || !changed || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.patch("/api/me", { timezone: tz.trim() }, { schema: MeResponseSchema });
      auth.setUser(res.user);
      setMsg({ tone: "info", text: "Saat dilimi kaydedildi. Bundan sonraki harcamalar yeni saat dilimine göre tarihlenir." });
    } catch (err) {
      setMsg({ tone: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard title="Hesap">
      <div>
        <p className="text-sm text-muted">Kullanıcı adı</p>
        <p className="text-lg font-semibold">{user.username}</p>
      </div>
      <form onSubmit={save} className="flex flex-col gap-2">
        <TextField
          label="Saat dilimi"
          name="timezone"
          list="timezone-options"
          value={tz}
          onChange={(e) => setTz(e.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          error={tz.trim() !== "" && !valid ? "Geçerli bir saat dilimi yazın (ör. Europe/Istanbul)." : null}
        />
        <datalist id="timezone-options">
          {timeZoneOptions().map((z) => (
            <option key={z} value={z} />
          ))}
        </datalist>
        <p className="text-sm text-muted">Geçmiş harcamaların tarihleri değişmez; yeni harcamalar bu saat dilimine göre kaydedilir.</p>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <Button type="submit" disabled={!valid || !changed || busy}>
          Saat dilimini kaydet
        </Button>
      </form>
    </SectionCard>
  );
}

function PasswordCard({ user }: { user: User }) {
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<{ current?: string; next?: string; again?: string; general?: string }>({});
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const errs: typeof errors = {};
    if (next.length < MIN_PASSWORD_LENGTH) errs.next = `Parola en az ${MIN_PASSWORD_LENGTH} karakter olmalı.`;
    if (again !== next) errs.again = "Parolalar aynı değil.";
    setErrors(errs);
    setDone(false);
    if (Object.keys(errs).length > 0) return;
    setBusy(true);
    try {
      await api.post("/api/auth/password", { currentPassword: current, newPassword: next });
      setCurrent("");
      setNext("");
      setAgain("");
      setDone(true);
      void qc.invalidateQueries({ queryKey: keys.sessions(user.id) });
    } catch (err) {
      if (err instanceof ApiError && err.code === "INVALID_CREDENTIALS") setErrors({ current: "Mevcut parola hatalı." });
      else if (err instanceof ApiError && err.code === "WEAK_PASSWORD")
        setErrors({ next: `Parola en az ${MIN_PASSWORD_LENGTH} karakter olmalı.` });
      else setErrors({ general: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard title="Parolayı değiştir" hint="Değiştirdiğinizde diğer cihazlardaki oturumlar kapatılır; bu cihazda açık kalırsınız.">
      <form onSubmit={submit} className="flex flex-col gap-3">
        <input type="text" name="username" value={user.username} autoComplete="username" readOnly hidden />
        <TextField
          label="Mevcut parola"
          type="password"
          name="current-password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          error={errors.current}
          required
        />
        <TextField
          label={`Yeni parola (en az ${MIN_PASSWORD_LENGTH} karakter)`}
          type="password"
          name="new-password"
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={errors.next}
          required
        />
        <TextField
          label="Yeni parola (tekrar)"
          type="password"
          name="new-password-again"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
          error={errors.again}
          required
        />
        {errors.general && <Notice tone="error">{errors.general}</Notice>}
        {done && <Notice>Parola değiştirildi. Diğer cihazlardaki oturumlar kapatıldı.</Notice>}
        <Button type="submit" variant="primary" disabled={busy || !current || !next || !again}>
          Parolayı değiştir
        </Button>
      </form>
    </SectionCard>
  );
}

function SessionsCard({ user }: { user: User }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: keys.sessions(user.id),
    queryFn: () => api.get("/api/auth/sessions", { schema: SessionListResponseSchema }),
    staleTime: 0,
  });
  const now = useNow(60_000);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function revoke(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await api.delete(`/api/auth/sessions/${id}`);
      await qc.invalidateQueries({ queryKey: keys.sessions(user.id) });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  }

  const sessions = [...(q.data?.sessions ?? [])].sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeenAt - a.lastSeenAt);
  return (
    <SectionCard title="Oturumlar" hint="Bu hesapla giriş yapılmış cihazlar.">
      {q.isPending && <p className="text-sm text-muted">Yükleniyor…</p>}
      {q.isError && <Notice tone="error">{errorMessage(q.error)}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      <ul className="flex flex-col divide-y divide-border">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                {describeUserAgent(s.userAgent)}
                {s.current && <span className="ml-2 rounded-full bg-accent/20 px-2 py-0.5 text-xs font-semibold text-accent">Bu cihaz</span>}
              </p>
              <p className="text-sm text-muted">Son etkinlik: {formatLastActive(s.lastSeenAt, now, user.timezone)}</p>
            </div>
            {!s.current && (
              <Button disabled={busyId !== null} onClick={() => void revoke(s.id)} aria-label={`${describeUserAgent(s.userAgent)} oturumunu kapat`}>
                Kapat
              </Button>
            )}
          </li>
        ))}
      </ul>
    </SectionCard>
  );
}
