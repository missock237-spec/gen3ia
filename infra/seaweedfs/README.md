# SeaweedFS — base de données souveraine de gen3

SeaweedFS (https://github.com/seaweedfs/seaweedfs) sert de couche de base de
données de gen3 sur le VPS : **toutes les données sont conservées sur le
disque du VPS** (montages bind), sans aucun cloud tiers.

## Architecture (VPS, `/opt/seaweedfs/`)

| Service | Port (127.0.0.1) | Rôle | Données sur disque |
|---|---|---|---|
| master | 9333 | topologie, allocation volumes | `/opt/seaweedfs/data/master` |
| volume | 8080 | stockage des données (chunks) | `/opt/seaweedfs/data/volumes` (.dat/.idx) |
| filer | 8888 | arborescence + REST | `/opt/seaweedfs/data/filerdb` (leveldb2) |
| s3 | 8333 | passerelle S3 (SDK `@aws-sdk/client-s3`) | — (proxy filer) |

Réplication `000` (volume unique local) : souveraineté totale, zéro
dépendance externe. Les ports sont liés à 127.0.0.1 — rien n'est exposé
publiquement ; l'app pm2 `gen3ia` tourne sur le même hôte.

## Utilisation depuis le code (serveur)

`lib/storage/seaweedfs.ts` expose :

- **Niveau binaire** : `putObject` / `getObject` / `headObject` /
  `deleteObject` / `listObjects` (bucket `gen3db`, endpoint
  `http://127.0.0.1:8333`, path-style, timeouts bornés comme r2.ts) ;
- **Niveau « base de documents »** : `sauverDoc(collection, id, doc)` /
  `lireDoc` / `supprimerDoc` / `listerDocs` — chaque enregistrement est un
  fichier JSON `collections/<collection>/<id>.json` versionné par SeaweedFS.

```ts
import { sauverDoc, lireDoc, listerDocs } from "@/lib/storage/seaweedfs";

await sauverDoc("episodes", "2026-12-11-a", { texte: "…", horodatage: Date.now() });
const doc = await lireDoc("episodes", "2026-12-11-a");
const ids = await listerDocs("episodes");
```

Diagnostic production : `GET /api/storage/seaweedfs-status` avec le header
`x-seaweedfs-diag-secret` (secret `SEAWEEFS_DIAG_SECRET`, injecté dans
`/opt/gen3ia/.env.production.local` par le workflow `seaweedfs-verify`) —
effectue un cycle put/get/list/delete complet via le SDK S3.

## Configuration (variables, toutes optionnelles)

| Variable | Défaut | Sens |
|---|---|---|
| `SEAWEEFS_S3_ENDPOINT` | `http://127.0.0.1:8333` | passerelle S3 |
| `SEAWEEFS_S3_BUCKET` | `gen3db` | bucket de la base gen3 |
| `SEAWEEFS_ACCESS_KEY_ID` / `SEAWEEFS_SECRET_ACCESS_KEY` | `anonymous` | identifiants (passerelle sans identités) |
| `SEAWEEFS_DIAG_SECRET` | — | garde de la route de diagnostic |

## Opérations

```bash
cd /opt/seaweedfs
docker compose up -d        # démarrer
docker compose ps           # état
docker compose restart      # redémarrage — les données restent sur disque
curl http://127.0.0.1:9333/cluster/status
```

Sauvegarde : `tar czf sauvegarde-seaweedfs.tgz /opt/seaweedfs/data` (à froid
de préférence). Workflows : `seaweedfs-install.yml` (déploiement + preuve de
persistance), `seaweedfs-verify.yml` (diagnostic app ↔ SeaweedFS).
