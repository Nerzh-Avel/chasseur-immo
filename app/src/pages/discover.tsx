import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CAT_LABEL, euro, go, Icon, properties, toast, updateProperty, type Prop } from "../lib";
import { Empty, Facts, Photo, ScoreRing } from "../components";

/** Maisons à proposer : compatibles, non encore triées (ou écartées mais modifiées significativement depuis). */
function queue(all: Prop[]): Prop[] {
  return all
    .filter((p) => p.status === "active" && p.compatible)
    .filter((p) => (!p.swipe && !["refuse", "archive", "visite"].includes(p.userStatus)) || p.swipeStale)
    .sort((a, b) => b.score - a.score);
}

export function Discover() {
  const all = properties.value;
  const [done, setDone] = useState<Set<string>>(new Set());
  const [undo, setUndo] = useState<{ p: Prop; action: string } | null>(null);
  const q = useMemo(() => (all ? queue(all).filter((p) => !done.has(p.id)) : null), [all, done]);
  if (!q) return <div class="deck skeleton" />;
  const top = q[0];
  const next = q[1];

  const act = async (p: Prop, action: "like" | "nope" | "visit") => {
    setDone(new Set([...done, p.id]));
    setUndo({ p, action });
    if (action === "like") { await updateProperty(p.id, { swipe: "like", favorite: true }); toast("Ajoutée aux favoris ♥"); }
    if (action === "nope") { await updateProperty(p.id, { swipe: "dislike", user_status: "refuse", favorite: false }); toast("Maison écartée"); }
    if (action === "visit") { await updateProperty(p.id, { swipe: "like", user_status: "a_visiter", favorite: true }); toast("Ajoutée à « À visiter »"); }
  };
  const doUndo = async () => {
    if (!undo) return;
    const { p } = undo;
    await updateProperty(p.id, { swipe: null, favorite: p.favorite, user_status: p.userStatus });
    const s = new Set(done); s.delete(p.id); setDone(s); setUndo(null);
  };

  return (
    <div>
      <div class="page-head discover-head">
        <div><h1>Découvrir</h1><p>{q.length} maison{q.length > 1 ? "s" : ""} à trier · glissez à droite pour garder, à gauche pour écarter</p></div>
        {undo && <button class="btn sm" onClick={doUndo}><Icon.back /> Annuler</button>}
      </div>
      {!top ? (
        <Empty title="Vous avez tout vu !" text="Les nouvelles maisons compatibles apparaîtront ici dès leur détection. Les maisons écartées ne reviennent qu'en cas de baisse de prix significative." icon={<Icon.sparkle />} />
      ) : (
        <>
          <div class="deck">
            {next && <SwipeCard key={next.id} p={next} behind />}
            <SwipeCard key={top.id} p={top} onAct={(a) => act(top, a)} />
          </div>
          <div class="deck-actions">
            <button class="round nope" aria-label="Écarter" title="Écarter (←)" onClick={() => act(top, "nope")}><Icon.x /></button>
            <button class="round small info" aria-label="Voir la fiche" title="Fiche complète" onClick={() => go(`/bien/${top.id}`)}><Icon.info /></button>
            <button class="round small visit" aria-label="À visiter" title="Marquer à visiter" onClick={() => act(top, "visit")}><Icon.calendar /></button>
            <button class="round like" aria-label="Garder en favori" title="Favori (→)" onClick={() => act(top, "like")}><Icon.heartFill /></button>
          </div>
          <KeyHandler onKey={(k) => (k === "ArrowRight" ? act(top, "like") : k === "ArrowLeft" ? act(top, "nope") : k === "ArrowUp" ? go(`/bien/${top.id}`) : null)} />
        </>
      )}
    </div>
  );
}

function KeyHandler({ onKey }: { onKey: (k: string) => void }) {
  const ref = useRef(onKey);
  ref.current = onKey;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (["ArrowRight", "ArrowLeft", "ArrowUp"].includes(e.key)) { e.preventDefault(); ref.current(e.key); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  return null;
}

function SwipeCard({ p, onAct, behind }: { p: Prop; onAct?: (a: "like" | "nope") => void; behind?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const [photo, setPhoto] = useState(0);
  const [dx, setDx] = useState(0);
  const [dy, setDy] = useState(0);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const photos = p.photos.length ? p.photos : [p.photo];

  const onDown = (e: PointerEvent) => { if (behind) return; start.current = { x: e.clientX, y: e.clientY, t: Date.now() }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); };
  const onMove = (e: PointerEvent) => { if (!start.current) return; setDx(e.clientX - start.current.x); setDy((e.clientY - start.current.y) * 0.3); };
  const onUp = (e: PointerEvent) => {
    if (!start.current) return;
    const moved = Math.abs(dx);
    const fast = moved > 40 && Date.now() - start.current.t < 250;
    start.current = null;
    if (moved > 110 || fast) {
      const dir = dx > 0 ? 1 : -1;
      setLeaving(dir as 1 | -1);
      setTimeout(() => onAct?.(dir > 0 ? "like" : "nope"), 220);
    } else {
      if (moved < 6) {
        // tap : photo suivante / précédente selon le côté
        const rect = el.current!.getBoundingClientRect();
        const left = e.clientX - rect.left < rect.width / 3;
        if (e.clientY - rect.top < rect.height * 0.75) setPhoto((i) => (left ? Math.max(0, i - 1) : Math.min(photos.length - 1, i + 1)));
      }
      setDx(0); setDy(0);
    }
  };
  const tx = leaving ? leaving * 700 : dx;
  const style = behind
    ? { transform: "scale(.95) translateY(14px)", opacity: 0.85, transition: "transform .3s" }
    : { transform: `translate(${tx}px, ${dy}px) rotate(${tx / 18}deg)`, transition: start.current ? "none" : "transform .3s ease" };
  return (
    <div ref={el} class="swcard" style={style} onPointerDown={onDown as any} onPointerMove={onMove as any} onPointerUp={onUp as any} onPointerCancel={() => { start.current = null; setDx(0); setDy(0); }}>
      <div class="ph">
        <Photo src={photos[photo] ?? null} eager />
        <div class="shade" />
        {photos.length > 1 && <div class="dots">{photos.map((_, i) => <i key={i} class={i === photo ? "on" : ""} />)}</div>}
        <span class="stamp like" style={{ opacity: Math.max(0, Math.min(1, dx / 100)) }}>J'AIME</span>
        <span class="stamp nope" style={{ opacity: Math.max(0, Math.min(1, -dx / 100)) }}>NON</span>
        <div class="info">
          <b>{euro(p.price)}</b>
          <div style={{ fontWeight: 600 }}>{p.city}</div>
          <Facts p={p} />
        </div>
      </div>
      <div class="bottom">
        <ScoreRing score={p.score} category={p.category} size={54} />
        <div class="grow" style={{ minWidth: 0 }}>
          <div class={`cat-pill cat-${p.category}`}>{CAT_LABEL[p.category]}</div>
          <div class="small" style={{ marginTop: 6, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical" as any }}>
            {p.strengths.length ? `+ ${p.strengths.slice(0, 2).join(" · ")}` : p.summary}
          </div>
          {p.swipeStale && <div class="tiny" style={{ color: "var(--accent)", fontWeight: 700 }}>Revenue suite à une baisse de prix</div>}
        </div>
      </div>
    </div>
  );
}
