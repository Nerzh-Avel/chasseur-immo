import type { Db } from "../engine/db";
import { kvGet, kvSet, nowIso } from "../engine/db";

/**
 * « github » (gratuit) : le moteur de recherche tourne dans GitHub Actions, lancé par ce serveur.
 * « worker » : le moteur tourne dans le Worker Cloudflare (nécessite l'offre payante).
 */
export type EngineMode = "github" | "worker";

export interface DispatchEnv {
  githubRepo?: string; // « utilisateur/depot »
  githubToken?: string;
  githubWorkflow?: string;
  githubRef?: string;
}

export interface DispatchState { at: string; ok: boolean; reason: string; error?: string; status?: number }

/** Demande à GitHub Actions de lancer un passage du moteur. */
export async function dispatchEngine(db: Db, env: DispatchEnv, reason: string, fetcher: typeof fetch = fetch): Promise<DispatchState> {
  let state: DispatchState;
  if (!env.githubRepo || !env.githubToken) {
    state = { at: nowIso(), ok: false, reason, error: "dépôt GitHub ou jeton non configuré" };
  } else {
    // Pas plus d'un lancement par minute (GitHub garde de toute façon un seul passage en attente).
    const prev = await kvGet<DispatchState>(db, "dispatch");
    if (prev?.ok && Date.now() - Date.parse(prev.at) < 60_000 && reason === "cron") return prev;
    try {
      const res = await fetcher(`https://api.github.com/repos/${env.githubRepo}/actions/workflows/${env.githubWorkflow ?? "moteur.yml"}/dispatches`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.githubToken}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "chasseur-immo",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ref: env.githubRef ?? "main", inputs: { raison: reason } }),
      });
      state = res.status === 204 || res.ok
        ? { at: nowIso(), ok: true, reason, status: res.status }
        : { at: nowIso(), ok: false, reason, status: res.status, error: `GitHub a répondu HTTP ${res.status} : ${(await res.text()).slice(0, 200)}` };
    } catch (e) {
      state = { at: nowIso(), ok: false, reason, error: `GitHub injoignable : ${(e as Error).message}` };
    }
  }
  await kvSet(db, "dispatch", state);
  return state;
}
