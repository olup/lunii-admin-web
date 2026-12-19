const MiB = 1024 * 1024;

export const formatMiB = (bytes: number) =>
  `${Math.max(1, Math.ceil(bytes / MiB)).toLocaleString("fr-FR")} Mo`;

// True when the browser refused a write because the disk or the origin quota is full.
// Errors are often wrapped, so the whole `cause` chain is checked.
export function isOutOfSpace(error: unknown) {
  let current = error;
  for (let depth = 0; current && depth < 10; depth++) {
    if (current instanceof DOMException && current.name === "QuotaExceededError")
      return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export type TemporarySpace = { available: number; used: number };

// Space this site uses and may still use for temporary files (OPFS), where
// the ZIP is extracted and the converted files wait before the copy.
// Chrome derives the quota from the free disk space of the computer.
export async function temporarySpace(): Promise<TemporarySpace | undefined> {
  try {
    const { quota, usage } = await navigator.storage.estimate();
    if (quota === undefined || usage === undefined) return undefined;
    return { available: Math.max(0, quota - usage), used: usage };
  } catch {
    return undefined;
  }
}

export const availableTemporarySpace = async () =>
  (await temporarySpace())?.available;

export async function directorySize(
  directory: FileSystemDirectoryHandle,
): Promise<number> {
  let size = 0;
  for await (const entry of directory.values()) {
    size +=
      entry.kind === "file"
        ? (await entry.getFile()).size
        : await directorySize(entry);
  }
  return size;
}

export function temporarySpaceMessage(available?: number, needed?: number) {
  const detail =
    available !== undefined && needed !== undefined
      ? ` ${formatMiB(available)} disponibles, au moins ${formatMiB(needed)} nécessaires.`
      : available !== undefined
        ? ` ${formatMiB(available)} disponibles.`
        : "";
  return `Pas assez d’espace sur cet ordinateur pour préparer ce pack.${detail} Libérez de l’espace disque, puis réessayez.`;
}

export function deviceSpaceMessage(packSize?: number) {
  const detail =
    packSize !== undefined ? ` Ce pack occupe environ ${formatMiB(packSize)}.` : "";
  return `La Lunii n’a plus assez d’espace libre.${detail} Retirez des packs de la Lunii, puis réessayez.`;
}
