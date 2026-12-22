const MiB = 1024 * 1024;

export const formatMiB = (bytes: number) =>
  `${Math.max(1, Math.ceil(bytes / MiB)).toLocaleString("fr-FR")} Mo`;

function causedBy(error: unknown, domExceptionName: string) {
  let current = error;
  for (let depth = 0; current && depth < 10; depth++) {
    if (current instanceof DOMException && current.name === domExceptionName)
      return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

export const isOutOfSpace = (error: unknown) =>
  causedBy(error, "QuotaExceededError");

export const isMissingFile = (error: unknown) =>
  causedBy(error, "NotFoundError");

export type TemporarySpace = { available: number; used: number };

// OPFS usage and remaining quota; Chrome derives the quota from the computer's free disk space.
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
