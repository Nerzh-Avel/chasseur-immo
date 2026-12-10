# Chasseur Immo — mode d'emploi

Votre agent personnel qui cherche, 24 h/24, une maison au sud de Clermont-Ferrand, la note sur 100, vous prévient des bonnes affaires et vous présente le tout dans une application installable sur téléphone et ordinateur.

---

## 1. Ce que fait l'agent

| Étape | Détail |
|---|---|
| **Recherche** | Vérification toutes les 10 min : Bien'ici toutes les 15 min ; Figaro Immobilier, ParuVendu et immobilier.notaires.fr toutes les 30 min (modifiable). Leboncoin, SeLoger, Logic-Immo et PAP via leurs **alertes e-mail officielles** (voir § 5). |
| **Tri** | Ne garde que les maisons des communes surveillées, en dessous de budget + 25 %, au-dessus de 75 % de la surface minimale. Ces marges permettent de détecter un bien qui devient compatible après une baisse de prix. |
| **Doublons** | Une même maison publiée sur plusieurs sites est regroupée en **une seule fiche**. Le regroupement repose sur la surface, le terrain, le prix, les chambres, le DPE et la ressemblance des textes. |
| **Suivi** | Détecte les baisses et hausses de prix, les remises en ligne et les retraits. Un retrait n'est déclaré qu'après **deux** collectes **réussies** consécutives sans l'annonce, pour éviter les faux retraits. |
| **Analyse** | Lecture du texte : garage, jardin, chambres, état, travaux, viager, ruine, rénovation intégrale, mitoyenneté, potentiel. Chaque information est marquée **confirmée** (écrite dans l'annonce), **estimée** (calculée) ou **inconnue**. Rien n'est inventé. |
| **Note /100** | Localisation 25 · Prix 25 · Surface et chambres 15 · Jardin 15 · Garage 10 · État 10. La pondération est modifiable. Chaque note est détaillée dans la fiche. |
| **Compatibilité** | Un bien qui manque **avec certitude** un critère obligatoire n'est jamais compatible, quelle que soit sa note. Un bien dont une information manque reste compatible, avec la mention « à vérifier ». |
| **IA (facultatif)** | Analyse approfondie (texte + photos) **uniquement** des biens compatibles notés ≥ 55, une seule fois par version de l'annonce, plafonnée par jour. |
| **Notifications** | Push sur téléphone et ordinateur, e-mail et/ou application ntfy. Une seule notification par événement : elle n'est renvoyée qu'en cas de changement significatif. |

**Catégories** : 90+ opportunité exceptionnelle · 75–89 très intéressante · 60–74 à étudier · < 60 faible intérêt.

**Le jardin** est distingué du terrain. Si l'annonce donne la surface du jardin, elle est « confirmée ». Sinon, l'agent l'**estime** à partir du terrain, en retirant l'emprise de la maison, du garage et des accès. La fiche signale alors « à vérifier ».

---

## 2. Utiliser l'application

- **Installer sur iPhone** : ouvrez l'adresse dans Safari, puis Partager → *Sur l'écran d'accueil*. Ouvrez ensuite l'application depuis l'icône et activez les notifications dans *Réglages*. Sur iPhone, les notifications ne fonctionnent que si l'application est installée de cette façon.
- **Installer sur Android ou ordinateur** : dans Chrome ou Edge, choisissez « Installer l'application » dans la barre d'adresse ou le menu.
- **Accueil** : état de l'agent, bouton *Rechercher maintenant*, meilleures maisons, baisses de prix, nouveautés.
- **Maisons** : catégories (Nouvelles, Exceptionnelles, Favoris, À contacter, À visiter, Visitées, Refusées, Baisses de prix, Archivées, Hors critères…), filtres, tris, vue grille / liste / carte.
- **Découvrir** : une maison à la fois. Glissez à droite pour la garder (favori), à gauche pour l'écarter. Sur ordinateur, utilisez les boutons ou les flèches ← →. Un bouton *Annuler* est disponible. Une maison écartée revient si son prix baisse d'au moins 3 % ou si elle devient compatible.
- **Fiche** : photos, caractéristiques avec leur provenance (survolez ou touchez une valeur), détail de la note, critères, points forts et faibles, travaux, points à vérifier, historique du prix, plateformes de diffusion, mini-carte, notes personnelles (enregistrées automatiquement) et commentaires.
- **Carte** : contours des communes (traits pleins pour le secteur prioritaire, pointillés pour le secondaire) et prix des biens. Un cercle pointillé indique une position approximative. Quand seule la commune est connue, les biens sont regroupés sur la commune : aucune adresse n'est inventée.
- **Comparer** : jusqu'à 4 maisons côte à côte (bouton « + Comparer » sur les cartes).
- **Santé de l'agent** : état réel de chaque source, erreurs, bouton *Relancer*, coûts de l'IA, base de données. Une recherche échouée y est **toujours** affichée comme échouée.
- **Réglages** : critères, communes (ajout, suppression, activation, note de localisation), secteur secondaire, fréquences, sources, notifications, pondération, IA, thème clair ou sombre. Les changements s'appliquent immédiatement et toutes les maisons sont réévaluées.

---

## 3. Architecture (100 % gratuite)

```
Cloudflare Workers — offre gratuite
 ├─ Application (PWA) + API sécurisée /api/*   → app/, src/worker/
 ├─ Base de données D1                          → migrations/
 └─ Réveil toutes les 10 min ───────────────┐
                                             ▼
GitHub Actions — gratuit (dépôt public)     .github/workflows/moteur.yml
 └─ Moteur : copie de la base → recherche, tri, doublons, analyse, IA, notifications
             → renvoi des seules modifications à la base         scripts/moteur-github.ts
Google Apps Script (votre Gmail)            → apps-script/alertes-email.gs
```

**Pourquoi deux services ?** L'offre gratuite de Cloudflare n'accorde que 10 ms de calcul par requête. C'est suffisant pour l'application, car le moteur pré-calcule tout ce qu'elle affiche. En revanche, la lecture des sites demande 0,2 à 1,7 s de calcul. Cette partie tourne donc sur GitHub Actions, gratuit et illimité pour un dépôt public.

- `src/engine/sources/` : un fichier par plateforme. Si un site change sa mise en page, seul ce fichier est à corriger. La page Santé signale aussitôt la source en erreur.
- `src/engine/text-analysis.ts` : lecture du texte des annonces. `src/engine/scoring.ts` : critères et note. `src/engine/dedup.ts` : doublons.
- `scripts/mirror.ts` : copie de la base et renvoi des modifications. Les modifications que vous faites pendant un passage (favori, notes…) ne sont jamais écrasées.
- Respect des sites : identification honnête (`ChasseurImmoPerso/1.0`), rythme modéré, aucune collecte sur les sites qui la refusent. Pour ceux-là, ce sont les alertes officielles qui prennent le relais.
- Le moteur peut aussi tourner directement dans Cloudflare (`ENGINE = "worker"` dans `wrangler.toml`). Cela nécessite l'offre payante à 5 $/mois et n'est pas utilisé ici.

### Commandes utiles (ordinateur avec Node.js 22)

Installer les dépendances :

```bash
npm install
```

Lancer les tests automatiques :

```bash
npm test
```

Vérifier les types :

```bash
npm run typecheck
```

Faire une recherche réelle en local (base `data/local.db`) :

```bash
npm run local:run -- --force
```

Ouvrir l'application en local sur http://localhost:8788 :

```bash
APP_PASSWORD=choisissez-un-mot-de-passe npm run local:serve
```

Déployer une nouvelle version de l'application :

```bash
npm run deploy
```

---

## 4. Installation (une seule fois)

Comptes nécessaires : **GitHub** et **Cloudflare**, tous deux gratuits et sans carte bancaire.

**A. Cloudflare**
1. Créez la base, puis reportez l'identifiant affiché dans `wrangler.toml` (`database_id`) :

```bash
npx wrangler d1 create chasseur-immo
```

2. Créez les tables :

```bash
npx wrangler d1 migrations apply chasseur-immo --remote
```

3. Indiquez votre dépôt dans `wrangler.toml` (`GITHUB_REPO = "votre-nom/chasseur-immo"`), puis enregistrez les secrets. La valeur de chacun vous est demandée :

```bash
npx wrangler secret put APP_PASSWORD
```

```bash
npx wrangler secret put SESSION_SECRET
```

```bash
npx wrangler secret put INGEST_TOKEN
```

```bash
npx wrangler secret put GITHUB_TOKEN
```

   `GITHUB_TOKEN` est un jeton GitHub « fine-grained » limité à ce dépôt, avec la seule permission *Actions : lecture et écriture*. Il sert uniquement à réveiller le moteur.

4. Déployez :

```bash
npm run deploy
```

**B. GitHub** (dépôt **public** `chasseur-immo` contenant ce code), dans Settings → Secrets and variables → Actions :

| Secret | Contenu |
|---|---|
| `CF_API_TOKEN` | Jeton Cloudflare avec la permission *D1 : modification* |
| `CF_ACCOUNT_ID` | Identifiant de votre compte Cloudflare |
| `D1_DATABASE_ID` | Identifiant de la base (étape A1) |
| `APP_URL` | Adresse de l'application (https://chasseur-immo.….workers.dev) |
| `ANTHROPIC_API_KEY` | Facultatif : analyse IA |
| `RESEND_API_KEY` | Facultatif : notifications par e-mail |

Les secrets ne sont jamais visibles publiquement, même si le dépôt est public. **Ce qui est public** : le code, et donc les réglages par défaut (secteur, budget). Vos annonces, favoris, notes et réglages restent dans la base Cloudflare, protégée par votre mot de passe.

La première recherche complète a lieu dans les 10 minutes. Vous recevez ensuite **un seul** message récapitulatif, et non une notification par annonce.

**Sécurité** : l'accès est protégé par un mot de passe et un cookie signé (HttpOnly, Secure, SameSite=Strict, 90 jours). L'accès est bloqué 15 minutes après 5 erreurs. Les clés sont stockées dans les secrets Cloudflare et GitHub. Le site n'est pas indexé par les moteurs de recherche.

---

## 5. Alertes e-mail (Leboncoin, SeLoger, Logic-Immo, PAP)

Ces sites refusent les robots ; leur alerte e-mail est le moyen officiel d'être prévenu.

1. Sur chaque site, avec votre compte, créez une recherche **Maison, achat, ≤ 300 000 €, ≥ 100 m², ≥ 3 chambres** sur vos communes, puis activez l'**alerte e-mail** (envoi immédiat si proposé) :
   - **Leboncoin** : Immobilier → Ventes immobilières → filtres → « Sauvegarder la recherche » → alertes activées.
   - **SeLoger** (alimente aussi Logic-Immo) : recherche → « Créer une alerte ».
   - **PAP** : recherche → « Recevoir les nouvelles annonces par e-mail ».
2. Sur script.google.com, choisissez *Nouveau projet* et collez le contenu de `apps-script/alertes-email.gs`. Renseignez `APP_URL` (l'adresse de l'application) et `INGEST_TOKEN` (le même que dans Cloudflare). Les alertes sont analysées au passage suivant du moteur, dans les 10 minutes.
3. Exécutez une fois la fonction **installer** et acceptez les autorisations Gmail. Les alertes sont ensuite transmises toutes les 10 minutes, puis étiquetées « chasseur-immo-traite ».

La page Santé affiche « Alertes e-mail : en attente d'alertes » tant qu'aucune alerte n'est arrivée. Une alerte n'indique souvent ni le terrain ni la description complète : la fiche le signale alors « à vérifier », avec le lien vers l'annonce.

---

## 6. Coûts : 0 €

| Service | Coût | Utilisation mesurée ou estimée |
|---|---|---|
| Cloudflare Workers (offre gratuite) | 0 € | Application + réveil du moteur : quelques centaines de requêtes par jour (limite : 100 000/jour). |
| Cloudflare D1 (offre gratuite) | 0 € | Un passage normal mesuré à **18 écritures** ; environ 3 000/jour au total (limite : 100 000/jour). Lectures estimées à environ 150 000/jour (limite : 5 millions). Base d'environ 5 Mo (limite : 5 Go). |
| GitHub Actions (dépôt public) | 0 € | Gratuit et sans limite de minutes pour un dépôt public. Un passage dure 1 à 3 minutes. |
| Notifications push, ntfy | 0 € | — |
| E-mails (Resend) | 0 € | Facultatif ; 3 000 e-mails par mois gratuits. |
| Alertes e-mail et Apps Script | 0 € | Votre compte Google. |
| **IA Claude** | Facultative (payante) | ≈ 0,06 $ par analyse (Opus 5.5) ou ≈ 0,002 $ (Haiku 5.5). **Sans clé, rien n'est facturé** : l'analyse automatique du texte fonctionne seule. |

---

## 7. Limites connues (honnêtement)

- **Délai** : un passage peut attendre quelques minutes si les serveurs de GitHub sont chargés. Une annonce est donc détectée en 10 à 20 minutes environ, au lieu de 5 à 15.
- **Dépôt public** : condition de la gratuité de GitHub Actions. Le code est visible, mais aucune donnée personnelle ni aucune clé n'y figure.
- Leboncoin, SeLoger, Logic-Immo et PAP ne sont couverts qu'à travers leurs alertes e-mail (aucune collecte directe, par respect de leurs règles). L'extraction des e-mails a été testée sur des e-mails construits sur le modèle de ces alertes, pas encore sur de vraies alertes : à vérifier dès les premières reçues.
- Les annonces d'agences et de mandataires (iad, Safti, Capifrance, Orpi, Century 21…) sont couvertes quand elles sont diffusées sur Bien'ici ou Figaro, ce qui est très majoritairement le cas.
- La surface du **jardin** est rarement indiquée : elle est le plus souvent **estimée** à partir du terrain et doit être vérifiée.
- Les sites peuvent filtrer différemment les serveurs de GitHub et ceux de mon environnement de test : à vérifier lors du premier passage réel. La page Santé l'indiquera.
- Si un site modifie sa structure, la source concernée passe en erreur dans la page Santé. Elle n'est jamais présentée comme réussie et doit être corrigée dans `src/engine/sources/`.
