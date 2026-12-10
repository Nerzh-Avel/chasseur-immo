import type { Fetcher } from "./types";

export const USER_AGENT = "ChasseurImmoPerso/1.0 (veille immobiliere personnelle, non commerciale)";

export class SourceError extends Error {
  constructor(message: string, public readonly status?: number, public readonly blocked = false) {
    super(message);
  }
}

/** Requête HTTP avec délai d'expiration, nouvelle tentative limitée et détection des blocages. */
export async function httpGet(
  fetcher: Fetcher,
  url: string,
  opts: { accept?: string; timeoutMs?: number; retries?: number } = {},
): Promise<string> {
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 25000);
    try {
      const res = await fetcher(url, {
        headers: { "User-Agent": USER_AGENT, Accept: opts.accept ?? "text/html,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "fr-FR,fr;q=0.9" },
        signal: ctrl.signal,
        redirect: "follow",
      });
      const body = await res.text();
      if (res.status === 403 || res.status === 429 || /datadome|captcha-delivery|cf-chl|Just a moment\.\.\./i.test(body.slice(0, 3000))) {
        throw new SourceError(`Accès refusé par la plateforme (HTTP ${res.status}, protection anti-robot)`, res.status, true);
      }
      if (!res.ok) throw new SourceError(`HTTP ${res.status}`, res.status);
      return body;
    } catch (e) {
      lastErr = e;
      if (e instanceof SourceError && (e.blocked || (e.status && e.status < 500))) throw e;
      if (attempt < retries) await sleep(1500 * (attempt + 1));
    } finally {
      clearTimeout(t);
    }
  }
  if (lastErr instanceof SourceError) throw lastErr;
  const msg = lastErr instanceof Error ? (lastErr.name === "AbortError" ? "Délai d'attente dépassé" : lastErr.message) : String(lastErr);
  throw new SourceError(`Erreur réseau : ${msg}`);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&euro;/g, "€")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

export function stripTags(html: string): string {
  return decodeEntities(html.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s+/g, "\n")
    .trim();
}

export function parseFrNumber(s: string | undefined | null): number | undefined {
  if (!s) return undefined;
  const n = Number(s.replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}
