/**
 * Capsule fichiers du live-agent — accès en lecture/écriture jailé au root
 * autorisé, à base de DESCRIPTEURS vérifiés (zéro fenêtre TOCTOU).
 *
 * Sous Linux, le chemin est parcouru composant par composant depuis des
 * descripteurs ancrés (/proc/self/fd), avec O_NOFOLLOW|O_DIRECTORY sur chaque
 * parent et O_NOFOLLOW sur le fichier final. Sur les autres OS, les liens
 * symboliques observés sont refusés avant ouverture. Les contrôles de type et
 * taille portent sur le descripteur final, pas sur un chemin ré-ouvert.
 */

import { constants as fsConstants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import path from "node:path";

export function createFileCapsule(root: string, maxBytes: number) {
  const resolvedRoot = path.resolve(root);

  /** Jail de résolution — identique à l'ancien safeFilePath (tests conservés). */
  function resolveInside(requestedPath: string): string {
    if (
      !requestedPath ||
      requestedPath.includes("\0") ||
      requestedPath.includes("\\") ||
      requestedPath.split("/").includes("..")
    ) {
      throw new Error("Unsafe live file path.");
    }
    const resolved = path.resolve(resolvedRoot, requestedPath);
    const relative = path.relative(resolvedRoot, resolved);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error("Live file path escapes the authorized root.");
    }
    return resolved;
  }

  async function openTarget(
    requestedPath: string,
    flags: number,
    mode?: number,
  ): Promise<{ handle: Awaited<ReturnType<typeof open>>; closeParents: () => Promise<void> }> {
    const target = resolveInside(requestedPath);
    const relative = path.relative(resolvedRoot, target);
    const segments = relative.split(path.sep).filter(Boolean);
    if (segments.length === 0) throw new Error("A regular file path is required.");

    const parents: Awaited<ReturnType<typeof open>>[] = [];
    try {
      if (process.platform !== "linux") {
        const rootMetadata = await lstat(resolvedRoot);
        if (rootMetadata.isSymbolicLink() || !rootMetadata.isDirectory()) {
          throw new Error("Live file root must be a real directory, not a symbolic link.");
        }
      }
      let current = await open(resolvedRoot, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
      parents.push(current);
      let currentPath = resolvedRoot;
      for (const segment of segments.slice(0, -1)) {
        currentPath = path.join(currentPath, segment);
        const anchoredPath = process.platform === "linux"
          ? `/proc/self/fd/${current.fd}/${segment}`
          : currentPath;
        if (process.platform !== "linux") {
          const metadata = await lstat(currentPath);
          if (metadata.isSymbolicLink() || !metadata.isDirectory()) {
            throw new Error("Live file path contains a symbolic link or non-directory parent.");
          }
        }
        current = await open(anchoredPath, fsConstants.O_RDONLY | fsConstants.O_DIRECTORY | fsConstants.O_NOFOLLOW);
        parents.push(current);
      }
      const finalPath = process.platform === "linux"
        ? `/proc/self/fd/${current.fd}/${segments.at(-1)}`
        : target;
      if (process.platform !== "linux") {
        const fileMetadata = await lstat(finalPath);
        if (fileMetadata.isSymbolicLink()) {
          throw new Error("Live file path cannot be a symbolic link.");
        }
      }
      const handle = await open(finalPath, flags | fsConstants.O_NOFOLLOW, mode);
      return {
        handle,
        closeParents: async () => {
          await Promise.all(parents.reverse().map((parent) => parent.close()));
        },
      };
    } catch (error) {
      await Promise.all(parents.reverse().map((parent) => parent.close().catch(() => undefined)));
      throw error;
    }
  }

  return {
    /** Lit un fichier du root autorisé (descripteur vérifié, UTF-8). */
    async read(requestedPath: string): Promise<string> {
      const opened = await openTarget(requestedPath, fsConstants.O_RDONLY);
      try {
        const metadata = await opened.handle.stat();
        if (!metadata.isFile() || metadata.size > maxBytes) {
          throw new Error("Live file is missing, not regular, or exceeds the size limit.");
        }
        return await opened.handle.readFile({ encoding: "utf8" });
      } finally {
        await opened.handle.close();
        await opened.closeParents();
      }
    },

    /**
     * Écrit un fichier du root autorisé en DEUX ouvertures sécurisées :
     * 1. O_CREAT|O_EXCL|O_NOFOLLOW — création atomique si le fichier n'existe
     *    pas encore (aucune fenêtre de création non exclusive) ;
     * 2. sur EEXIST : O_WRONLY|O_TRUNC|O_NOFOLLOW — écrasement d'un fichier
     *    EXISTANT sans le recréer (pas de combinaison O_CREAT+O_TRUNC, et le
     *    O_NOFOLLOW de chaque ouverture refuse tout symlink pivot).
     * Sémantique « w » de l'ancien writeFile conservée, mode 0600.
     */
    async write(requestedPath: string, content: string): Promise<number> {
      resolveInside(requestedPath);
      const buffer = Buffer.from(content, "utf8");
      if (buffer.byteLength > maxBytes) {
        throw new Error("Live file exceeds the size limit.");
      }
      let opened: Awaited<ReturnType<typeof openTarget>> | undefined;
      try {
        try {
          opened = await openTarget(
            requestedPath,
            fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL,
            0o600,
          );
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          if (code !== "EEXIST") throw error;
          opened = await openTarget(requestedPath, fsConstants.O_WRONLY | fsConstants.O_TRUNC, 0o600);
        }
        await opened.handle.writeFile(buffer);
        return buffer.byteLength;
      } finally {
        await opened?.handle.close();
        await opened?.closeParents();
      }
    },
  };
}
