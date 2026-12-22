/**
 * ORCHESTRATEUR ORDINATEUR — la boucle de contrôle gen3 ↔ ordinateur.
 *
 * BOUCLE (comme un humain) : OBSERVER (capture + texte de l'écran) →
 * DÉCIDER (planifier la prochaine action depuis la consigne et l'état
 * observé) → GARDER (sévérité + confirmation) → AGIR (via le pont local) →
 * DIFFUSER (bus temps réel). Répète jusqu'à la consigne accomplie ou le
 * budget d'étapes atteint.
 *
 * Le TRANSPORT est l'interface du pont local (scripts/pont-ordinateur.mjs,
 * Playwright/CDP sur l'ordinateur de l'utilisateur) : gen3 n'agit jamais
 * directement sur la machine — le pont est le seul exécutant.
 *
 * CONFIRMATION : les actions destructives appellent
 * demanderConfirmation() — en production c'est l'humain dans la boucle
 * (page live, bouton confirmer) ; en aucun cas gen3 ne se confirme
 * lui-même.
 */
import {
  AuditOrdinateur,
  BusTempsReel,
  classerAction,
  garderAction,
  type ActionOrdinateur,
  type EntreeAudit,
  type EvenementOrdinateur,
  type SeveriteAction,
} from "./protocole-ordinateur";

/** Interface du pont local (ce que l'ordinateur de l'utilisateur expose). */
export interface TransportOrdinateur {
  capture(): Promise<{ octets: number; description: string }>;
  extraireTexte(): Promise<string>;
  cliquer(x: number, y: number): Promise<void>;
  saisir(texte: string): Promise<void>;
  touche(touche: string): Promise<void>;
  defiler(px: number): Promise<void>;
  naviguer(url: string): Promise<void>;
}

export interface EtatEcran {
  description: string;
  texte: string;
}

/** Plan minimal déterministe — la V1 planifie par intention déclarée ; la
 *  vision gen3 (encodeur écran) affinera les coordonnées à partir des
 *  captures (même moteur que le banc-vision : jamais de clic au hasard). */
export interface EtapePlan {
  action: ActionOrdinateur;
  justification: string;
}

export function planifierConsigne(consigne: string): EtapePlan[] {
  const c = consigne.toLowerCase();
  const etapes: EtapePlan[] = [];
  const url = /(?:https?:\/\/[^\s]+)/.exec(c)?.[0];
  if (url) etapes.push({ action: { type: "naviguer", params: { url } }, justification: "la consigne cite une adresse : s'y rendre d'abord" });
  const recherche = /(?:recherche|cherche|trouve)\s+([^,.]+)/.exec(c)?.[1];
  if (recherche) {
    etapes.push({ action: { type: "saisir", params: { texte: recherche.trim() } }, justification: `saisir « ${recherche.trim()} » dans le champ observé` });
    etapes.push({ action: { type: "touche", params: { touche: "Enter" } }, justification: "valider la recherche" });
  }
  etapes.push({ action: { type: "capture" }, justification: "observer le résultat avant la suite" });
  return etapes;
}

export interface ResultatConsigne {
  session: string;
  etapesExecutees: number;
  bilan: string;
  ecranFinal: EtatEcran;
}

export class OrchestrateurOrdinateur {
  readonly audit = new AuditOrdinateur();
  readonly flux = new BusTempsReel();

  constructor(
    private readonly transport: TransportOrdinateur,
    /** Confirmation humaine (dans la boucle) pour les actions destructives. */
    private readonly demanderConfirmation: (action: ActionOrdinateur) => Promise<boolean>,
    private readonly budgetEtapes = 24,
    private readonly idSession = `ord-${Date.now().toString(36)}`,
  ) {}

  /** Un tour de boucle : observer → décider → garder → agir → diffuser. */
  async executerEtape(etape: EtapePlan): Promise<{ ok: boolean; detail: string }> {
    const { action } = etape;
    const severite: SeveriteAction = classerAction(action);
    this.flux.publier({ type: "decision", session: this.idSession, action, severite, justification: etape.justification });

    // GARDE — les actions destructives exigent la confirmation HUMAINE.
    const confirmation = severite === "destructive" ? await this.demanderConfirmation(action) : false;
    const verdict = garderAction(action, confirmation);
    this.audit.journaliser(this.idSession, action, verdict);
    this.flux.publier({ type: "verdict", session: this.idSession, autorisee: verdict.autorisee, raison: verdict.raison });
    if (!verdict.autorisee) return { ok: false, detail: verdict.raison };

    let ok = true;
    let detail = "exécutée";
    try {
      switch (action.type) {
        case "capture": {
          const c = await this.transport.capture();
          this.flux.publier({ type: "capture", session: this.idSession, description: c.description, tailleOctets: c.octets });
          detail = `capture ${c.octets} octets — ${c.description}`;
          break;
        }
        case "extraire-texte":
          detail = `texte observé : ${(await this.transport.extraireTexte()).slice(0, 120)}`;
          break;
        case "naviguer":
          await this.transport.naviguer(String(action.params?.url ?? ""));
          detail = `navigation vers ${String(action.params?.url ?? "")}`;
          break;
        case "clic":
          await this.transport.cliquer(Number(action.params?.x ?? 0), Number(action.params?.y ?? 0));
          detail = `clic (${Number(action.params?.x ?? 0)}, ${Number(action.params?.y ?? 0)})`;
          break;
        case "saisir":
          await this.transport.saisir(String(action.params?.texte ?? ""));
          detail = `saisie « ${String(action.params?.texte ?? "").slice(0, 60)} »`;
          break;
        case "touche":
          await this.transport.touche(String(action.params?.touche ?? ""));
          detail = `touche ${String(action.params?.touche ?? "")}`;
          break;
        case "defiler":
          await this.transport.defiler(Number(action.params?.px ?? 0));
          detail = `défilement ${Number(action.params?.px ?? 0)} px`;
          break;
        case "attendre":
          detail = "attente";
          break;
        default:
          ok = false;
          detail = `type d'action non exécutable ici : ${action.type}`;
      }
    } catch (e) {
      ok = false;
      detail = e instanceof Error ? e.message : "échec transport";
    }
    this.flux.publier({ type: "resultat", session: this.idSession, action, ok, detail });
    return { ok, detail };
  }

  /** La consigne complète, bornée par le budget d'étapes. */
  async traiterConsigne(consigne: string, plan: readonly EtapePlan[] = planifierConsigne(consigne)): Promise<ResultatConsigne> {
    this.flux.publier({ type: "consigne", session: this.idSession, texte: consigne });
    let executees = 0;
    let bilan = "aucune étape";
    for (const etape of plan.slice(0, this.budgetEtapes)) {
      const r = await this.executerEtape(etape);
      executees += 1;
      bilan = r.detail;
      if (!r.ok && classerAction(etape.action) === "destructive") {
        // une action destructive refusée NE bloque pas le reste (garde
        // informatée) mais elle est auditable — on continue la consigne.
        continue;
      }
      if (!r.ok) break; // échec technique : la boucle s'arrête honnêtement
    }
    const ecran = await this.observer();
    this.flux.publier({ type: "fin", session: this.idSession, bilan: `${executees} étape(s) — ${bilan}` });
    return { session: this.idSession, etapesExecutees: executees, bilan, ecranFinal: ecran };
  }

  async observer(): Promise<EtatEcran> {
    const c = await this.transport.capture();
    const texte = await this.transport.extraireTexte();
    return { description: c.description, texte };
  }

  entreesAudit(): readonly EntreeAudit[] {
    return this.audit.toutes();
  }

  abonnerFlux(fn: (e: EvenementOrdinateur) => void): () => void {
    return this.flux.abonner(fn);
  }
}
