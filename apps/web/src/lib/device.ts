/** Readable device name from a User-Agent string, e.g. "Chrome · Android". */
export function describeUserAgent(ua: string | null | undefined): string {
  if (!ua) return "Bilinmeyen cihaz";
  let browser = "Tarayıcı";
  if (/Edg(e|A|iOS)?\//.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/.test(ua)) browser = "Opera";
  else if (/SamsungBrowser\//.test(ua)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//.test(ua)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(ua)) browser = "Chrome";
  else if (/Safari\//.test(ua)) browser = "Safari";
  else if (/^node|undici|curl/i.test(ua)) browser = "Komut satırı";

  let os = "";
  const android = /Android\s+([\d.]+)/.exec(ua);
  if (android) os = `Android ${(android[1] ?? "").split(".")[0]}`;
  else if (/iPhone/.test(ua)) os = "iPhone";
  else if (/iPad/.test(ua)) os = "iPad";
  else if (/Windows/.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/.test(ua)) os = "macOS";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Linux|X11/.test(ua)) os = "Linux";
  return os ? `${browser} · ${os}` : browser;
}

/** "az önce", "5 dk önce", "3 sa önce", "dün", "12 Ara 2026". */
export function formatLastActive(ms: number, nowMs: number, timeZone: string): string {
  const diff = Math.max(0, nowMs - ms);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "az önce";
  if (min < 60) return `${min} dk önce`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} sa önce`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "dün";
  if (days < 7) return `${days} gün önce`;
  return new Intl.DateTimeFormat("tr-TR", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(ms));
}
