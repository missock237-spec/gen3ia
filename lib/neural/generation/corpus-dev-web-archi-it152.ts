/**
 * CORPUS DÉVELOPPEMENT WEB — ARCHITECTURE & CONSTRUCTION (it.152b,
 * entraînement « créer tout site/app/architecture logicielle via code »).
 *
 * Paires RÉDIGÉES (cœur de qualité — doctrine du projet : les paires
 * écrites sont la source la plus fiable), connaissances STANDARD
 * d'ingénierie web et logicielle. Aucune statistique inventée : chaque
 * réponse énonce des pratiques établies et leurs conditions d'usage.
 * Thèmes : architecture (mono/micro, hexagonale, event-driven), frontend
 * (SPA/SSR/SSG, état, accessibilité, responsive), backend/API (REST,
 * auth, WebSocket), données (SQL/NoSQL, index, cache), sécurité (OWASP
 * courants, headers), qualité/ops (tests, CI/CD, déploiement,
 * observabilité) et PROCÉDURES de construction (site vitrine, e-commerce,
 * SaaS, temps réel, dashboard).
 *
 * Module PUR — aucune dépendance Node. Sert au raisonnement multi-sauts
 * (lib/neural/reasoning) : ces paires sont les étapes chaînables.
 * CONTRAINTE it.152 : aucune séquence chiffre-séparateur-chiffre dans les
 * réponses (la garde numérique it.86-b la lirait comme une équation).
 */

import type { PaireLangage } from "./corpus";

const THEME = "developpement-web:architecture";

const PAIRE = (motif: string, reponse: string): PaireLangage => ({
  motif,
  reponse,
  theme: THEME,
});

export const CORPUS_DEV_WEB_ARCHI_IT152: readonly PaireLangage[] = [
  // ─── Architectures générales ────────────────────────────────────────────
  PAIRE("c'est quoi une architecture monolithique",
    "Une architecture monolithique déploie l'application comme UN seul processus : interface, logique métier et accès aux données vivent dans le même codebase. Avantages : simplicité de développement, débogage et déploiement ; transactions locales. Limite : tous les modules scalent ensemble et une régression peut affecter l'ensemble. C'est le choix par défaut pour un MVP ou une petite équipe."),
  PAIRE("c'est quoi une architecture microservices",
    "L'architecture microservices découpe le système en services indépendants, chacun propriétaire d'un domaine métier et déployable seul. Avantages : scalabilité ciblée, équipes parallèles, technologies hétérogènes. Coûts : orchestration, réseau, cohérence des données, observabilité. À réserver aux organisations qui maîtrisent déjà le déploiement continu."),
  PAIRE("monolithe ou microservices comment choisir",
    "Critères de choix : taille de l'équipe, maturité du déploiement, domaines métier distincts, besoins de scalabilité différentiels. Règle éprouvée : commencer par un MONOLITHE MODULAIRE (frontières de modules claires), puis extraire en microservices uniquement les domaines qui exigent un scaling ou un déploiement indépendant. Migrer tôt sans besoin réel ajoute du coût d'orchestration sans bénéfice."),
  PAIRE("c'est quoi l'architecture hexagonale",
    "L'architecture hexagonale (ports et adaptateurs) place le domaine métier au centre, entouré de ports (interfaces) que des adaptateurs implémentent : base de données, HTTP, files, tests. Le métier ne dépend d'aucun framework : les dépendances pointent VERS l'intérieur. Bénéfices : domaine testable sans infrastructure, remplacement des adaptateurs, frontières explicites."),
  PAIRE("c'est quoi le pattern MVC",
    "MVC sépare trois responsabilités : le Modèle (données et règles métier), la Vue (présentation) et le Contrôleur (reçoit la requête, met à jour le modèle, choisit la vue). Le flux : requête → contrôleur → modèle → vue → réponse. MVC reste la base de la plupart des frameworks web ; ses limites apparaissent quand le contrôleur devient un fourre-tout — d'où les variantes en couches."),
  PAIRE("c'est quoi une architecture event-driven",
    "Une architecture event-driven fait communiquer les composants par des ÉVÉNEMENTS (fait accompli) publiés dans un bus ou une file : le producteur ignore qui consomme. Avantages : découplage fort, extensibilité (ajouter un consommateur sans toucher l'émetteur), résilience par retries. Vigilances : ordre des événements, idempotence des consommateurs, traçabilité (corréler les événements par identifiant)."),
  PAIRE("comment structurer une application web évolutive",
    "Étapes d'ingénierie : 1) séparer frontend et backend derrière une API versionnée ; 2) rendre le backend sans état pour scaler horizontalement ; 3) ajouter un cache HTTP puis un cache applicatif (Redis) avec invalidation explicite ; 4) placer un CDN devant les ressources statiques ; 5) indexer et lire-répliquer la base ; 6) déporter les traitements longs dans une file ; 7) instrumenter latences et erreurs avant d'optimiser."),
  PAIRE("c'est quoi la clean architecture",
    "La clean architecture empile des couches : entités (règles métier stables), cas d'usage (orchestration applicative), adaptateurs (interface, base, services externes), frameworks. Règle d'or : les dépendances pointent vers l'INTÉRIEUR — le cas d'usage ne connaît ni Express ni la base, il reçoit des interfaces. Résultat : logique testable sans serveur, changements d'infrastructure localisés."),
  PAIRE("comment découper une application en modules",
    "Méthode : découper par DOMAINE MÉTIER (catalogue, commandes, facturation), pas par type technique. Chaque module expose une interface publique explicite, garde son état privé, et les dépendances entre modules restent unidirectionnelles. Test : pouvoir extraire un module en service sans réécrire ses consommateurs — sinon la frontière est artificielle."),
  PAIRE("c'est quoi la méthode 12 factor",
    "Le 12-factor décrit les applications adaptées au cloud : codebase unique versionnée, dépendances déclarées, configuration en VARIABLES D'ENVIRONNEMENT (jamais en dur), services tiers comme ressources attachées, processus sans état et jetables, ports autodéclarés, logs sur stdout, tâches d'admin rejouables. Ces règles rendent le déploiement reproductible sur tout environnement."),
  // ─── Frontend ───────────────────────────────────────────────────────────
  PAIRE("SPA ou SSR comment choisir",
    "Choisir selon le profil du contenu : pages publiques indexables (marketing, blog, e-commerce) → SSR ou SSG pour le SEO et le premier rendu ; application métier authentifiée (back-office, outil) → SPA, où le SEO est inutile et l'interactivité domine. Hybrides : pages statiques générées + îlots interactifs. Critère décisif : d'où viennent les utilisateurs et qu'est-ce qui doit être indexé."),
  PAIRE("c'est quoi le rendu côté serveur SSR",
    "Le SSR (server-side rendering) génère le HTML de la page SUR LE SERVEUR à chaque requête : l'utilisateur reçoit immédiatement un contenu complet, le JavaScript prend ensuite le relais (hydratation). Avantages : SEO, premier rendu rapide sur mobile. Coûts : charge serveur, latence de génération, complexité de l'hydratation — d'où le cache des pages rendues."),
  PAIRE("c'est quoi le rendu statique SSG",
    "Le SSG (static site generation) préconstruit TOUTES les pages au build : le serveur ne fait que servir des fichiers, souvent via CDN. Résultat : latence minimale, sécurité maximale (pas de runtime), coût négligeable. Limite : contenu figé au build — les données changantes exigent une regénération (rebuild planifié) ou des îlots dynamiques côté client."),
  PAIRE("comment gérer l'état global d'une SPA",
    "Principes : distinguer l'état SERVEUR (données distantes, cachées avec invalidation) de l'état UI (modales, filtres) ; ne globaliser que ce qui est réellement partagé (session, thème, panier) ; dériver le reste au calcul. Anti-patterns : dupliquer les données serveur dans le store global, synchroniser à la main. Outils : caches de requêtes orientés clés (TanStack Query) pour l'état serveur, store minimal pour l'UI."),
  PAIRE("comment organiser les composants d'une interface",
    "Organisation éprouvée : composer l'interface du GÉNÉRIQUE vers le spécifique (atomes : bouton, champ ; molécules : champ étiqueté ; organismes : formulaire complet ; pages). Les design tokens (couleurs, espacements, typographies) sont déclarés une fois et consommés partout. Règle de gouvernement : un composant ne connaît que ses props, jamais la page qui l'héberge."),
  PAIRE("c'est quoi une PWA",
    "Une PWA (progressive web app) est une application web installable qui fonctionne hors ligne : manifeste d'installation, service worker qui intercepte et cache les requêtes (stratégies cache-first pour les statiques, network-first pour les données), notifications push optionnelles. Bénéfice : expérience d'app native sans store ; vigilance : fraîcheur des données cachées et mises à jour du service worker."),
  PAIRE("c'est quoi le responsive design",
    "Le responsive design adapte l'interface à tout écran : approche MOBILE-FIRST (styles de base pensés pour petit écran, enrichis par media queries), unités fluides (%, clamp, flex/grid), points de rupture choisis d'après le CONTENU (quand la ligne se casse), pas d'après des appareils précis. Vérification systématique : 375 px (mobile), tablette, desktop, et jamais de défilement horizontal."),
  PAIRE("comment rendre un site accessible",
    "Fondations d'accessibilité : HTML sémantique (titres hiérarchisés, boutons réels, landmarker), navigable au CLAVIER avec focus visible, contrastes conformes WCAG (4.5:1 pour le texte courant), alternatives textuelles aux images, libellés de formulaires associés, ARIA seulement en complément. Tester avec un lecteur d'écran et un parcours 100 % clavier — l'audit automatisé ne couvre qu'une part des défauts."),
  PAIRE("comment optimiser les Core Web Vitals",
    "Trois signaux, trois leviers : LCP (plus grand élément de contenu) → précharger la ressource critique, images dimensionnées et modernes, serveur rapide ; INP (interactivité) → découper le JavaScript long, différer le non-critique, minimiser le travail sur le thread principal ; CLS (stabilité visuelle) → réserver les dimensions des images/embeds, éviter d'insérer du contenu au-dessus du chargé. Mesurer sur le terrain, pas seulement en labo."),
  PAIRE("c'est quoi le lazy loading",
    "Le lazy loading diffère le chargement de ce qui n'est pas visible immédiatement : images sous la ligne de flottaison (loading=lazy), modules JavaScript chargés au besoin (import dynamique), routes découpées en chunks. Bénéfice direct : premier rendu plus rapide et LCP amélioré. Vigilance : éviter le lazy sur l'image LCP, précharger ce qui apparaît au scroll imminent."),
  // ─── Backend et API ─────────────────────────────────────────────────────
  PAIRE("comment concevoir une API REST",
    "Conception REST : nommer des RESSOURCES par des substantifs pluriels (/commandes), exprimer l'action par les verbes HTTP (GET lisant, POST créant, PUT/PATCH modifiant, DELETE supprimant), renvoyer les codes corrects (codes 200 à 204 pour le succès, codes 400 à 422 pour les erreurs client, et 500 réservé aux fautes du serveur), paginer les listes, versionner (/v1), renvoyer des erreurs structurées et documenter le contrat (OpenAPI)."),
  PAIRE("REST ou GraphQL comment choisir",
    "REST convient quand les ressources sont simples, le cache HTTP exploitable et les clients variés ; GraphQL convient quand les clients ont besoin de FORMES DE DONNÉES variables (mobile léger, dashboard dense) et composent plusieurs entités en une requête. Coûts GraphQL : complexité du cache, contrôle de profondeur des requêtes, autorisation par champ. Par défaut : REST ; GraphQL quand la variété des vues domine."),
  PAIRE("c'est quoi une WebSocket et quand l'utiliser",
    "Une WebSocket est un canal BIDIRECTIONNEL persistant au-dessus de TCP : le serveur pousse sans que le client demande. Usage légitime : chat, collaboration, jeux, marchés — quand la latence de poussée compte dans les deux sens. Alternatives : SSE (flux serveur→client, HTTP pur, reconnectable) pour notifications et flux ; polling pour des données tolérantes. Vigilances : reconnexion, état des rooms, scalabilité via pub/sub partagé."),
  PAIRE("comment authentifier des utilisateurs",
    "Deux modèles éprouvés : SESSION (identifiant opaque en cookie httpOnly + SameSite, état côté serveur ou store partagé) — simple à révoquer, adapté au web classique ; TOKEN (JWT signé, vérifiable sans stockage serveur) — adapté aux API multi-clients et microservices, avec expiration courte et refresh rotatif. Risques JWT à couvrir : révocation (liste noire courte durée), fuite par stockage local. Fédération d'identité : OAuth2/OIDC."),
  PAIRE("comment stocker des mots de passe",
    "Règle absolue : JAMAIS de mot de passe en clair ni de hash simple (SHA alone). Utiliser un algorithme à coût adaptatif et salé : Argon2id (recommandé) ou bcrypt — le coût rend les attaques hors ligne coûteuses. Compléments : vérification de fuite (listes de mots de passe compromis), politique de complexité raisonnable (favoriser la longueur), réinitialisation par lien à durée courte et usage unique."),
  PAIRE("c'est quoi OAuth2",
    "OAuth2 est un cadre de DÉLÉGATION d'autorisation : l'utilisateur autorise une application à accéder à ses ressources SANS lui donner son mot de passe, via des jetons à portée limitée (scopes) et durée courte. Flux courants : code d'autorisation + PKCE pour apps web/mobiles, client credentials pour service-à-service. OIDC ajoute l'identité (id_token). Ne jamais implémenter les flux dépréciés (mot de passe implicite)."),
  PAIRE("comment gérer les autorisations RBAC",
    "RBAC attribue des RÔLES (lecteur, éditeur, administrateur) et les permissions par rôle ; la décision se prend côté SERVEUR à chaque requête (jamais seulement dans l'UI). Bonnes pratiques : permissions fines exprimées sur les RESSOURCES (pouvoir éditer CETTE commande), vérification centralisée dans le pipeline de requêtes, journalisation des refus. Les rôles personnalisés exigent des tests explicites de chaque combinaison sensible."),
  PAIRE("comment gérer les erreurs d'une API",
    "Politique d'erreurs : distinguer erreur CLIENT (4xx, message exploitable, code stable) d'erreur SERVEUR (5xx, détails en logs, message générique au client — jamais de pile exposée). Format uniforme (code, message, détails, identifiant de corrélation), logs STRUCTURÉS avec l'identifiant de corrélation pour relier une plainte à ses traces. Les erreurs attendues (validation) ne sont pas des exceptions : les traiter en valeur."),
  PAIRE("comment versionner une API",
    "Versionner le CONTRAT : chemin (/v1) ou en-tête. Règles : ne JAMAIS casser un contrat vivant (retirer un champ, resserrer une validation, changer un type) ; ajouter sans casser (champs optionnels, nouvelles routes) ; dépréciation annoncée (en-tête Sunset, documentation, fenêtre de transition) puis retrait effectif après migration des clients mesurée. Les réponses restent tolérantes en lecture : ignorer les champs inconnus."),
  PAIRE("c'est quoi la pagination par curseur",
    "La pagination par CURSEUR (clé stable + direction) évite les défauts de l'offset : pas de pages sautées quand les données changent, performances constantes sur les grandes tables (la requête filtre sur l'index, sans compter les lignes précédentes). Le curseur est opaque et encodé ; le tri s'appuie sur une clé UNIQUE et stable (identifiant, horodatage). Limites : pas d'accès aléatoire à une page N — acceptable pour les flux."),
  // ─── Données ────────────────────────────────────────────────────────────
  PAIRE("SQL ou NoSQL comment choisir",
    "Choisir par FORME DES DONNÉES et exigences : relations riches, transactions multi-lignes, reporting ad hoc → relationnel (PostgreSQL par défaut solide) ; document volumineux auto-contenu, volume massif et schéma évolutif, accès par clé → document/clé-valeur (MongoDB, DynamoDB, Redis). Vigilances NoSQL : cohérence éventuelle, agrégations hors base. Anti-pattern : choisir NoSQL « pour la performance » sans modèle d'accès défini."),
  PAIRE("comment indexer une base de données",
    "Indexer les colonnes qui filtrent et trient RÉELLEMENT (clés de recherche, jointures, tris fréquents), composer les index multi-colonnes dans l'ordre d'utilisation (égalités d'abord, plage ensuite), couvrir les requêtes chaudes quand possible. Vigilances : chaque index coûte en écriture et en stockage ; mesurer avec EXPLAIN, supprimer les index jamais utilisés. Les index sur colonnes calculées exigent des fonctions indexées."),
  PAIRE("c'est quoi le problème N+1",
    "Le N+1 : une requête liste N éléments, puis N requêtes pour leurs détails (1 + N au total) — latence proportionnelle au volume. Détections : logs SQL qui explosent sur une page, ORM avec chargement paresseux non anticipé. Remèdes : chargement par LOT (IN sur les identifiants), jointure ou eager loading ciblé, cache par lot. Le batching explicite garde le contrôle du volume ramené."),
  PAIRE("comment concevoir un schéma relationnel",
    "Démarche : identifier les ENTITÉS et leurs relations (1-N, N-M via table d'association), normaliser (3NF) pour éliminer la redondance, PUIS dénormaliser de façon ciblée pour les lectures chaudes (compteurs, colonnes dupliquées justifiées). Règles : clés primaires stables, contraintes d'intégrité dans la base (NOT NULL, FK, UNIQUE), horodatages d'audit, et migrations versionnées dès le premier schéma."),
  PAIRE("c'est quoi une migration de base de données",
    "Une migration est un changement de schéma VERSIONNÉ et rejouable (script up/down ou historique linéaire). Discipline : migrations rétro-compatibles quand le code et la base se déploient indépendamment (ajouter la colonne, remplir, basculer la lecture, retirer l'ancien — expansion/contraction), testées sur un volume réaliste, avec plan de retour arrière. Jamais de DDL destructif direct en production."),
  PAIRE("comment cacher efficacement",
    "Stratégie en couches : cache HTTP (Cache-Control, ETag) pour les réponses cachables ; cache applicatif (Redis) pour les objets chers avec TTL ET invalidation explicite à l'écriture ; CDN pour les statiques. Règles d'or : clé de cache explicite (inclure la variante et l'utilisateur concerné), fraîcheur assumée (TTL court vaut mieux que cohérence chère), mesurer le taux de réussite avant d'ajouter une couche."),
  PAIRE("c'est quoi Redis et à quoi ça sert",
    "Redis est un magasin clé-valeur EN MÉMOIRE : cache d'objets et de sessions, compteurs et rate limiting (INCR atomique), files légères (listes/streams), verrous distribués avec précautions, pub/sub simple. Vigilances : la persistance n'est pas une garantie forte (prévoir reconstruibilité depuis la source), taille mémoire plafonnée et politique d'éviction explicite (allkeys-lru pour un cache pur)."),
  PAIRE("comment utiliser un CDN",
    "Un CDN sert les ressources depuis des nœuds proches de l'utilisateur : assets statiques avec empreinte de contenu et cache long (immutable), images optimisées et redimensionnées à la demande, HTML cachable court ou dynamique via edge. Règles : invalider par version (nouvelle empreinte) plutôt que par purge massive ; ne pas cachervia CDN ce qui dépend de la session ; mesurer l'offload réel."),
  PAIRE("c'est quoi une file de messages",
    "Une file (RabbitMQ, SQS, Kafka) découple producteurs et consommateurs : la requête HTTP répond vite, le travail long (email, traitement, vidéo) est exécuté par un worker avec RETRIES et lettre morte. Règles : messages idempotents (le consommateur peut être rejoué), payload par référence (identifiant, pas blob), supervision du retard de file comme signal de capacité."),
  // ─── Sécurité ───────────────────────────────────────────────────────────
  PAIRE("comment sécuriser une API REST",
    "Checklist de base : HTTPS partout ; authentification (sessions cookies httpOnly ou JWT courts) ; autorisation côté serveur par ressource ; VALIDATION de toute entrée (schéma, bornes, types) ; requêtes paramétrées (anti-injection) ; rate limiting par identité et par IP ; en-têtes de sécurité ; journaux d'audit des actions sensibles ; secrets hors du code (coffre). Tester les refus autant que les succès."),
  PAIRE("c'est quoi une injection SQL et comment l'éviter",
    "L'injection SQL insère du SQL hostile dans une requête construite par concaténation. Défense unique et suffisante : requêtes PARAMÉTRÉES / ORM (les valeurs ne sont jamais analysées comme SQL), plus une validation des entrées et des comptes de base à privilèges minimaux. Échapper « à la main » est un piège : les contournements sont nombreux. Même les commentaires et tris (ORDER BY) doivent être contraints par liste blanche."),
  PAIRE("c'est quoi XSS",
    "XSS injecte du script dans la page d'une victime : stocké (persisté en base), réfléchi (dans la requête) ou DOM (construction côté client). Défenses : échappement contextuel à la SORTIE (HTML, attribut, JS, URL), politique CSP (bloque le script non autorisé), jamais d'innerHTML avec des données utilisateur, nettoyage du HTML riche avec une bibliothèque éprouvée. Le cookie de session protégé (httpOnly) limite l'impact."),
  PAIRE("c'est quoi CSRF",
    "CSRF force le navigateur d'un utilisateur AUTHENTIFIÉ à émettre une requête à son insu (le cookie part automatiquement). Défenses : jeton anti-CSRF synchronisé sur les requêtes modifiantes, attributs de cookie SameSite=Lax/Strict, vérification d'origine, et ne jamais faire d'action modifiante en GET. Les API à jetons (Authorization header, pas de cookie) sont moins exposées si les CORS sont stricts."),
  PAIRE("quels en-têtes de sécurité HTTP",
    "En-têtes essentiels : Content-Security-Policy (sources de script/objet autorisées), Strict-Transport-Security (HTTPS forcé, durée longue), X-Content-Type-Options: nosniff, Referrer-Policy stricte, Permissions-Policy minimale, X-Frame-Options ou frame-ancestors (anti-clickjacking), Cache-Control: no-store sur les réponses sensibles. Déployer progressivement en mode rapport (CSP report-only) puis bloquant."),
  PAIRE("c'est quoi CORS",
    "CORS (Cross-Origin Resource Sharing) contrôle quels ORIGINES peuvent appeler l'API depuis un navigateur : le serveur déclare les origines autorisées (Access-Control-Allow-Origin explicite — jamais « * » avec des credentials), les méthodes et en-têtes admis, et répond aux préflights OPTIONS. Vigilance : CORS ne remplace pas l'authentification — c'est un contrôle de navigateur, pas une barre côté serveur."),
  PAIRE("comment limiter les abus rate limiting",
    "Rate limiting par CLÉ d'identité (IP, utilisateur, clé API) avec fenêtres et quotas différenciés (anonyme vs authentifié vs coûteux), stockage atomique partagé (Redis INCR/expire), réponses 429 avec Retry-After, file d'attente ou backoff pour les clients légitimes. Compléments : défense contre le bourrage d'identifiants (délais progressifs, CAPTCHA gradué), surveillance des ratios d'erreur par source."),
  // ─── Qualité et opérations ──────────────────────────────────────────────
  PAIRE("comment tester une application web",
    "Pyramide de tests : BEAUCOUP de tests unitaires rapides (logique pure), assez de tests d'intégration (API + base réelle de test), peu de tests E2E sur les parcours critiques (connexion, achat, paiement). Règles : un test vérifie UN comportement, indépendant et rejouable ; données de test explicites ; CI exécute tout à chaque push. Les bugs de production deviennent des tests de régression avant correction."),
  PAIRE("c'est quoi la CI/CD",
    "CI : chaque push déclenche un build reproductible + lint + tests — une branche qui ne passe pas ne fusionne pas. CD : le build validé est déployé AUTOMATIQUEMENT (staging puis production) avec vérifications de santé et retour arrière automatisé. Fondations : pipeline as code, secrets gérés par le runner, artefacts versionnés et immuables, fenêtres et canaries pour les déploiements risqués."),
  PAIRE("comment déployer sans coupure",
    "Stratégies sans interruption : déploiement ROLLING (instances remplacées progressivement derrière un équilibreur), BLUE/GREEN (deux environnements complets, bascule instantanée, retour arrière = rebascule), canary (une fraction du trafic vers la nouvelle version, mesures avant généralisation). Prérequis : migrations rétro-compatibles, healthchecks honnêtes, sessions/tokens tolérants aux deux versions coexistantes."),
  PAIRE("comment observer une application en production",
    "Trois piliers : LOGS structurés (JSON, niveaux, identifiant de corrélation par requête), MÉTRIQUES (latence p50/p95/p99, taux d'erreur, saturation, SLI/SLO explicites), TRACES distribuées (span par saut, propagation d'identifiant). Alertes sur les SYMPTÔMES utilisateurs (erreur, latence), pas sur chaque CPU haut. Tableau de bord unique : santé service → dépendances → capacité."),
  PAIRE("comment gérer la configuration par environnement",
    "Configuration : tout ce qui varie par environnement passe en VARIABLES D'ENVIRONNEMENT (12-factor) — URL de base, DSN de base, secrets. Secrets hors du dépôt (coffre, secrets du runner), rotation possible, jamais de fichier .env committé. Valider la config au DÉMARRAGE (échec rapide et explicite si une variable manque) plutôt qu'au premier usage en plein trafic."),
  PAIRE("c'est quoi le déploiement blue-green",
    "Blue-green maintient deux environnements complets : blue en production, green à la nouvelle version. Le basculement est une rotation d'équilibreur — instantanée et réversible. Conditions : base de données partagée avec migrations rétro-compatibles (les deux versions coexistent), coût doublé pendant la fenêtre, smoke tests sur green AVANT bascule, et plan de rebascule documenté."),
  // ─── Procédures de construction ─────────────────────────────────────────
  PAIRE("comment créer un site vitrine",
    "Étapes d'un site vitrine : 1) cadrer (objectif, cible, pages, contenus réels) ; 2) arborescence et maquettes (mobile d'abord) ; 3) intégration sémantique et responsive ; 4) performances (images légères, LCP) et accessibilité ; 5) SEO de base (titres, métadonnées, sitemap, données structurées) ; 6) formulaire de contact protégé (anti-spam) ; 7) analytics respectueux de la vie privée ; 8) déploiement statique via CDN, domaine et HTTPS."),
  PAIRE("comment créer un site e-commerce",
    "Composants critiques d'un e-commerce : catalogue (produits, variantes, stocks), panier persistant, tunnel de commande en peu d'étapes, PAIEMENT délégué à un prestataire (jamais de carte stockée soi-même — conformité), e-mails transactionnels, gestion des retours, TVA et mentions légales selon la juridiction, performance du catalogue (cache, pagination), et suivi (conversion, panier abandonné). Commencer par un sous-ensemble vendable (MVP) sur un marché test."),
  PAIRE("comment créer une application SaaS",
    "Composants d'un SaaS : multi-tenant (isolation par tenant dans le modèle de données), inscription et onboarding guidés, facturation récurrente déléguée (essais, prorata, changements de plan), limites et quotas par plan, tableau de bord d'usage, support et journaux d'audit, conformité des données (export, suppression RGPD). Technique : monolithe modulaire + files pour les tâches, feature flags pour les sorties."),
  PAIRE("comment créer une application temps réel",
    "Architecture temps réel : WebSocket (ou SSE si flux serveur→client seulement) pour la poussée ; état partagé au serveur (rooms, présence) ; pub/sub (Redis) pour scaler sur plusieurs instances ; reconnexion avec reprise (dernier événement reçu) ; atténuation des conflits si plusieurs utilisateurs éditent (opérations ordonnées, résolution déterministe). Mesurer la latence de bout en bout, pas seulement l'envoi."),
  PAIRE("comment créer un tableau de bord de données",
    "Dashboard efficace : décider d'abord des QUESTIONS auxquelles il répond (pas des graphiques à afficher) ; agrégations calculées côté API (requêtes indexées ou tables résumées), jamais dans le navigateur sur des données brutes ; cache des agrégats avec fraîcheur explicite ; pagination/lazy pour les tables longues ; filtres reproductibles (partage d'URL) ; droits appliqués aux données ET aux métriques."),
  PAIRE("comment planifier un projet web",
    "Planification : 1) périmètre MINIMAL vendable (MVP) écrit en une phrase ; 2) jalons livrables (chaque jalon déployable, pas une tranche technique) ; 3) risques majeurs traités d'abord (paiement, conformité, intégration externe) ; 4) estimation par fourchette avec incertitude assumée ; 5) boucle de retour utilisateur à chaque jalon ; 6) budget de dette technique explicité. Anti-pattern : planifier les couches techniques séquentiellement sans livrable visible."),
  PAIRE("comment migrer un site vers une nouvelle stack",
    "Migration maîtrisée : 1) inventaire (URLs, contenus, intégrations, trafic) ; 2) parallèle : la nouvelle stack tourne en coexistence sur des chemins ou sous-domaines ; 3) redirections 301 exactes (préserver le SEO) ; 4) parité fonctionnelle vérifiée par tests E2E avant bascule ; 5) bascule par ÉTAPES (contenu statique d'abord, parcours authentifiés ensuite) ; 6) mesure post-bascule (erreurs, SEO, performance) avec plan de retour arrière."),
  PAIRE("comment choisir une stack technique",
    "Critères d'une stack : compétences réelles de l'équipe (le facteur dominant), maturité de l'écosystème pour le DOMAINE (e-commerce, temps réel…), coût d'exploitation, recrutement, et capacité de sort (données portables, contrats d'API). Règle de prudence : pas de technologie expérimentale au cœur du MVP ; les choix structurants (langage, base) se changent cher — les choix périphériques se changent vite."),
  PAIRE("c'est quoi l'injection de dépendances",
    "L'injection de dépendances fournit à un composant ses collaborateurs (via constructeur) au lieu qu'il les construise : les dépendances deviennent des INTERFACES, l'assemblage se fait à la périphérie (composition root). Bénéfices : tests remplaçant les services réels par des doubles, configurations par environnement, frontières visibles. Excès à éviter : conteneurs magiques qui masquent les dépendances réelles."),
  PAIRE("comment organiser un projet full-stack",
    "Organisation full-stack : monorepo avec packages par frontière (app web, API, bibliothèques partagées, infra) OU dépôts séparés couplés par contrats d'API versionnés. Le partage de TYPES entre frontend et backend évite les dérives de contrat ; les contrats restent la référence (le client ne doit pas dépendre des internals du serveur). CI par package : ne rebuilder que ce qui a changé."),
];

export const TAILLE_DEV_WEB_ARCHI_IT152 = CORPUS_DEV_WEB_ARCHI_IT152.length;
