// Regras puras dos documentos: visibilidade das pastas (padrão ADR 0003), o nome que um ficheiro
// enviado recebe e a ordem das listas.

export type FolderScope = "all" | "public";

// deno-lint-ignore no-explicit-any
type DrizzleOps = any;
// deno-lint-ignore no-explicit-any
type DrizzleColumns = any;

/** Where-callback das pastas: tenant + soft-delete sempre; scope="public" só pastas públicas. */
export function buildFolderWhere(
  opts: { condominiumId: string; scope: FolderScope; folderId?: string },
) {
  return (e: DrizzleColumns, ops: DrizzleOps) => {
    const filters = [ops.eq(e.condominiumId, opts.condominiumId), ops.isNull(e.deletedAt)];
    if (opts.folderId) filters.push(ops.eq(e.id, opts.folderId));
    if (opts.scope === "public") filters.push(ops.eq(e.isPublic, true));
    return ops.and(...filters);
  };
}

const collator = new Intl.Collator("pt", { numeric: true, sensitivity: "base" });

/** "Ata_29.pdf" → "Ata 29": sem extensão e com `_` como espaço. */
export function documentNameFromFilename(filename: string): string {
  const base = filename.replace(/\.[^./\\]{1,8}$/, "");
  return base.replace(/[_\s]+/g, " ").trim().slice(0, 255) || "Documento";
}

/** Por nome, como se lê: "Atas" antes de "Plantas", "Ata 9" antes de "Ata 10". */
export function sortFolders<T extends { name: string }>(folders: T[]): T[] {
  return [...folders].sort((a, b) => collator.compare(a.name, b.name));
}

/** O mais recente primeiro; os sem data no fim, por nome. */
export function sortDocuments<T extends { name: string; date: string | null }>(docs: T[]): T[] {
  return [...docs].sort((a, b) => {
    if (a.date !== b.date) {
      if (a.date === null) return 1;
      if (b.date === null) return -1;
      return a.date < b.date ? 1 : -1;
    }
    return collator.compare(a.name, b.name);
  });
}
