import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";

import { requireUser } from "@/lib/security/authenticated-request";
import { rateLimitDistributed } from "@/lib/cache/redis";
import { putObject } from "@/lib/storage/r2";
import { newUlid, userDir } from "@/lib/storage/user-data-store";
import { ipFromRequest, recordTrainingAudit } from "@/lib/training/audit";
import { getProject, listDatasets, saveDataset } from "@/lib/training/repository";
import { assertAssetQuota, assertStorageQuota, assertUploadSize, trainingQuotas } from "@/lib/training/quotas";
import { validateDatasetFile } from "@/lib/training/validation/dataset-files";
import { datasetAssetSchema, datasetSplitSchema } from "@/lib/training/types";

export const maxDuration = 300;

/**
 * IMPORT LOCAL DE DATASET (multipart/form-data) — réseau supprimé.
 *
 * L'ancienne version téléchargeait des datasets depuis Hugging Face ou
 * Kaggle : cette couche EXTERNE a été retirée du projet. L'import accepte
 * désormais UNIQUEMENT des fichiers fournis localement par l'utilisateur
 * (form-data, champ « files »), validés par le MÊME pipeline que les
 * téléversements (stats, doublons, PII) puis stockés sur le stockage
 * first-party.
 *
 * Honnêteté : si AUCUN fichier ne passe, la réponse est 422 avec les
 * raisons — jamais un asset factice.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = request.headers.get("x-request-id")?.trim() || randomUUID();
  let userId = "";
  let projectId = "";
  try {
    const user = await requireUser(request);
    userId = user.uid;
    const { id } = await params;
    projectId = id;
    const project = await getProject(user.uid, id);
    if (!project) {
      return NextResponse.json(
        { error: "Projet introuvable.", requestId },
        { status: 404, headers: { "x-request-id": requestId } },
      );
    }

    const limit = await rateLimitDistributed(`training:import:${user.uid}`, {
      limit: 6,
      windowMs: 5 * 60_000,
    });
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Trop d'imports rapprochés : patientez quelques minutes.", requestId },
        { status: 429, headers: { "x-request-id": requestId } },
      );
    }

    // Compatibilité : toute demande de téléchargement hub est REFUSÉE (410).
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const corps = (await request.json().catch(() => null)) as { provider?: string } | null;
      if (corps && typeof corps.provider === "string") {
        return NextResponse.json(
          {
            error: "L'import depuis des hubs externes a été RETIRÉ du projet — gen3 fonctionne sans aucun service externe. Utilisez l'import local de fichiers (form-data).",
            requestId,
          },
          { status: 410, headers: { "x-request-id": requestId } },
        );
      }
      return NextResponse.json(
        { error: "Envoyez les fichiers en multipart/form-data (champ « files »).", requestId },
        { status: 400, headers: { "x-request-id": requestId } },
      );
    }

    await assertAssetQuota("datasets", user.uid, id);
    const quotas = trainingQuotas();
    const existing = await listDatasets(user.uid, id);
    if (existing.length >= quotas.maxDatasetsPerProject) {
      return NextResponse.json(
        { error: `Quota atteint : ${quotas.maxDatasetsPerProject} datasets maximum par projet.`, requestId },
        { status: 400, headers: { "x-request-id": requestId } },
      );
    }

    const form = await request.formData();
    const split = datasetSplitSchema.catch("unassigned").parse(form.get("split") ?? "unassigned");
    const fichiers = form.getAll("files").filter((f): f is File => f instanceof File);
    if (fichiers.length === 0) {
      return NextResponse.json(
        { error: "Aucun fichier reçu (champ form-data « files »).", requestId },
        { status: 400, headers: { "x-request-id": requestId } },
      );
    }

    await assertAssetQuota("datasets", user.uid, id);
    const imported: Array<{ id: string; name: string; rows: number }> = [];
    const skipped: Array<{ name: string; reason: string }> = [];

    for (const fichier of fichiers.slice(0, 10)) {
      try {
        const buffer = Buffer.from(await fichier.arrayBuffer());
        assertUploadSize(buffer.byteLength, `Fichier ${fichier.name}`);
        await assertStorageQuota(user.uid, buffer.byteLength);

        const report = validateDatasetFile(fichier.name, buffer);
        if (report.status === "rejected") {
          skipped.push({
            name: fichier.name,
            reason: report.findings.map((finding) => finding.message).join(" ") || "Contenu refusé par la validation.",
          });
          continue;
        }

        const assetId = newUlid();
        const storageKey = `${userDir(user.uid, "training-files", id)}/${assetId}`;
        await putObject({
          key: storageKey,
          body: buffer,
          contentType: fichier.type || "application/octet-stream",
          contentLength: buffer.byteLength,
        });

        const stamp = new Date().toISOString();
        const asset = datasetAssetSchema.parse({
          id: assetId,
          projectId: id,
          ownerId: user.uid,
          name: (fichier.name.split("/").pop() ?? fichier.name).slice(0, 180),
          format: report.format,
          source: "import-local",
          hubRef: null,
          originMetadata: {
            provider: "local",
            importedFiles: 1,
            skippedFiles: skipped.length,
            inspectedAt: stamp,
          },
          previewRows: report.stats.rows > 0 ? [] : [],
          storageKey,
          sizeBytes: buffer.byteLength,
          sha256: report.sha256,
          split,
          stats: report.stats,
          status: report.status,
          findings: [
            ...report.findings,
            {
              level: "info" as const,
              code: "import-local",
              message: "Fichier importé localement par l'utilisateur (aucun service externe).",
            },
          ],
          createdAt: stamp,
          updatedAt: stamp,
        });
        await saveDataset(user.uid, asset);
        imported.push({ id: asset.id, name: asset.name, rows: asset.stats.rows });
      } catch (error) {
        skipped.push({
          name: fichier.name,
          reason: error instanceof Error ? error.message : "Import impossible.",
        });
      }
    }

    // Audit (fire-and-forget).
    void recordTrainingAudit({
      uid: user.uid,
      action: "dataset.imported",
      entityType: "dataset",
      entityId: imported[0]?.id ?? id,
      projectId: id,
      ip: ipFromRequest(request),
      details: {
        provider: "local",
        importedFiles: imported.length,
        skippedFiles: skipped.length,
      },
    }).catch(() => undefined);

    if (imported.length === 0) {
      return NextResponse.json(
        {
          error: "Aucun fichier n'a pu être importé (détails dans « skipped »).",
          skipped,
          requestId,
        },
        { status: 422, headers: { "x-request-id": requestId } },
      );
    }

    return NextResponse.json(
      {
        datasets: imported,
        skipped,
        origin: { provider: "local" },
        requestId,
      },
      { headers: { "x-request-id": requestId } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import impossible.";
    const statut = message.includes("Quota") ? 400 : 400;
    return NextResponse.json(
      { error: message, requestId, userId, projectId },
      { status: statut, headers: { "x-request-id": requestId } },
    );
  }
}
