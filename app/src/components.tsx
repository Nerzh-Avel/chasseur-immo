import { useState } from "preact/hooks";
import { ago, CAT_LABEL, compareIds, euro, go, hasDrop, Icon, isNew, kEuro, m2, toggleCompare, toast, updateProperty, type Prop } from "./lib";

export function ScoreRing({ score, category, size = 52 }: { score: number; category: string; size?: number }) {
  const r = size / 2 - 4;
  const c = 2 * Math.PI * r;
  return (
    <div class={`score cat-${category}`} style={{ width: size, height: size }} title={`${score}/100 · ${CAT_LABEL[category as keyof typeof CAT_LABEL]}`}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--bg-soft)" stroke-width="5" fill="none" />
        <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--c)" stroke-width="5" fill="none" stroke-linecap="round" stroke-dasharray={`${(c * score) / 100} ${c}`} style={{ transition: "stroke-dasharray .8s ease" }} />
      </svg>
      <span class="val" style={{ fontSize: size * 0.34, color: "var(--c)" }}>{score}</span>
    </div>
  );
}

export function Photo({ src, alt = "", eager = false }: { src: string | null; alt?: string; eager?: boolean }) {
  const [err, setErr] = useState(false);
  if (!src || err) return <div class="noimg"><Icon.photo /></div>;
  return <img src={src} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" referrerpolicy="no-referrer" onError={() => setErr(true)} />;
}

export function FavButton({ p }: { p: Prop }) {
  return (
    <button class={`fav ${p.favorite ? "on" : ""}`} aria-label={p.favorite ? "Retirer des favoris" : "Ajouter aux favoris"} onClick={(e) => { e.stopPropagation(); updateProperty(p.id, { favorite: !p.favorite }).then(() => toast(p.favorite ? "Retiré des favoris" : "Ajouté aux favoris ♥")); }}>
      {p.favorite ? <Icon.heartFill /> : <Icon.heart />}
    </button>
  );
}

export function garageLabel(g: string | null) {
  return g === "double" ? "Garage double" : g === "oui" ? "Garage" : g === "absent" ? "Sans garage" : g === "carport" ? "Abri voiture" : "Garage ?";
}

export function Facts({ p, compact = false }: { p: Prop; compact?: boolean }) {
  return (
    <div class="facts">
      <span><Icon.area />{m2(p.surface)}</span>
      <span><Icon.bed />{p.bedrooms ?? "?"} ch.{p.bedroomsCertainty === "estimé" ? "*" : ""}</span>
      <span title={`Jardin ${p.gardenCertainty}`}><Icon.tree />{p.garden != null ? `${p.gardenCertainty === "confirmé" ? "" : "≈ "}${m2(p.garden)}` : p.land ? `terrain ${m2(p.land)}` : "?"}</span>
      {!compact && <span><Icon.car />{garageLabel(p.garage)}</span>}
    </div>
  );
}

export function PropertyCard({ p, delay = 0 }: { p: Prop; delay?: number }) {
  const inCmp = compareIds.value.includes(p.id);
  const drop = hasDrop(p);
  return (
    <article class={`card pcard ${!p.compatible || p.status === "removed" ? "dim" : ""}`} style={{ animationDelay: `${Math.min(delay, 12) * 40}ms` }} onClick={() => go(`/bien/${p.id}`)}>
      <div class="ph">
        <Photo src={p.photo} alt={`Maison à ${p.city ?? ""}`} />
        <div class="shade" />
        <div class="tl">
          {isNew(p) && <span class="badge newb">Nouveau</span>}
          {drop && <span class="badge drop"><Icon.down />{Math.round(((p.firstPrice! - p.price!) / p.firstPrice!) * 100)} %</span>}
          {p.status === "removed" && <span class="badge">Retirée</span>}
          {p.relistedAt && p.status === "active" && <span class="badge">Remise en ligne</span>}
          {p.category === "exceptionnelle" && p.compatible && <span class="badge accent">★ Exceptionnelle</span>}
        </div>
        <div class="tr">
          <FavButton p={p} />
          <button class={`cmp ${inCmp ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); toggleCompare(p.id); }} aria-label="Comparer">{inCmp ? "✓ " : "+ "}Comparer</button>
        </div>
        <div class="price">
          <b>{euro(p.price)}</b>
          <span>{p.city ?? "Commune inconnue"} · {ago(p.publishedAt ?? p.firstSeen)}</span>
        </div>
      </div>
      <div class="body">
        <div class="grow">
          <Facts p={p} />
          <div class="row" style={{ marginTop: 8, gap: 6 }}>
            <span class={`cat-pill cat-${p.category}`}>{p.compatible ? CAT_LABEL[p.category] : "Hors critères"}</span>
            {p.compatible && p.withUnknowns && <span class="badge warn" title="Critères à confirmer">{p.toVerify} à vérifier</span>}
          </div>
        </div>
        <ScoreRing score={p.score} category={p.compatible ? p.category : "faible"} />
      </div>
    </article>
  );
}

export function ListRow({ p }: { p: Prop }) {
  const drop = hasDrop(p);
  return (
    <div class={`card lrow ${!p.compatible ? "dim" : ""}`} onClick={() => go(`/bien/${p.id}`)}>
      <div style={{ width: "100%", height: "100%" }}><Photo src={p.photo} /></div>
      <div style={{ minWidth: 0 }}>
        <div class="row wrap" style={{ gap: 8 }}>
          <span class="pr">{euro(p.price)}</span>
          {drop && <span class="badge bad"><Icon.down />{kEuro(p.firstPrice! - p.price!)}</span>}
          {isNew(p) && <span class="badge brand">Nouveau</span>}
          {p.favorite && <span class="badge" style={{ color: "#e0465a" }}>♥</span>}
        </div>
        <div class="small" style={{ margin: "3px 0 6px", fontWeight: 600 }}>{p.city} <span class="muted">· {ago(p.publishedAt ?? p.firstSeen)}</span></div>
        <Facts p={p} compact />
      </div>
      <ScoreRing score={p.score} category={p.compatible ? p.category : "faible"} size={46} />
    </div>
  );
}

export function Empty({ title, text, icon }: { title: string; text?: string; icon?: preact.ComponentChild }) {
  return (
    <div class="empty">
      {icon ?? <Icon.home />}
      <h3 style={{ color: "var(--ink-2)" }}>{title}</h3>
      {text && <p>{text}</p>}
    </div>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label class="switch" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span />
    </label>
  );
}

export function Cert({ c }: { c: string }) {
  return <span class={`cert c-${c}`}>{c}</span>;
}
