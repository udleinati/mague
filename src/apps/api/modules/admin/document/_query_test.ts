// O nome de um documento enviado e a ordem em que as pastas e os documentos aparecem.

import { assertEquals } from "@std/assert";
import {
  buildFolderWhere,
  documentNameFromFilename,
  sortDocuments,
  sortFolders,
} from "./_query.ts";

// Mock de `e`/`ops`: devolve a árvore de filtros, sem Drizzle nem BD.
type Node = { kind: string; col?: string; val?: unknown; args?: Node[] };
const cols = { id: "id", condominiumId: "cid", isPublic: "isPublic", deletedAt: "deletedAt" };
const ops = {
  eq: (col: string, val: unknown): Node => ({ kind: "eq", col, val }),
  isNull: (col: string): Node => ({ kind: "isNull", col }),
  and: (...args: Node[]): Node => ({ kind: "and", args }),
};
const filters = (opts: Parameters<typeof buildFolderWhere>[0]) =>
  (buildFolderWhere(opts)(cols, ops) as Node).args!;

Deno.test("pastas no admin: todas as do condomínio, menos as apagadas", () => {
  assertEquals(filters({ condominiumId: "c1", scope: "all" }), [
    { kind: "eq", col: "cid", val: "c1" },
    { kind: "isNull", col: "deletedAt" },
  ]);
});

Deno.test("pastas no portal: só as públicas, também ao pedir uma pelo id", () => {
  // Saber o id de uma pasta privada não chega para a ver nem para descarregar o que lá está.
  assertEquals(filters({ condominiumId: "c1", scope: "public", folderId: "f1" }), [
    { kind: "eq", col: "cid", val: "c1" },
    { kind: "isNull", col: "deletedAt" },
    { kind: "eq", col: "id", val: "f1" },
    { kind: "eq", col: "isPublic", val: true },
  ]);
});

Deno.test("nome do documento: tira a extensão e lê `_` como espaço", () => {
  // Os uploads trocam espaços por `_`; o nome mostrado deve ler-se como o ficheiro original.
  assertEquals(documentNameFromFilename("Ata_29.pdf"), "Ata 29");
  assertEquals(documentNameFromFilename("Planta - Piso -1.PDF"), "Planta - Piso -1");
  assertEquals(
    documentNameFromFilename("Relatório de Contas 2025.pdf"),
    "Relatório de Contas 2025",
  );
  assertEquals(documentNameFromFilename("ata.v2.pdf"), "ata.v2");
});

Deno.test("nome do documento: nunca fica vazio", () => {
  assertEquals(documentNameFromFilename(".pdf"), "Documento");
  assertEquals(documentNameFromFilename("___.pdf"), "Documento");
});

Deno.test("pastas por ordem alfabética, sem distinguir maiúsculas nem acentos", () => {
  const names = sortFolders([
    { name: "Relatórios de Contas e Orçamentos" },
    { name: "plantas" },
    { name: "Atas" },
    { name: "Outros" },
    { name: "Regulamento" },
  ]).map((f) => f.name);
  assertEquals(names, [
    "Atas",
    "Outros",
    "plantas",
    "Regulamento",
    "Relatórios de Contas e Orçamentos",
  ]);
});

Deno.test("documentos: o mais recente primeiro, os sem data no fim por nome", () => {
  // Numa pasta de atas a 29 vem no topo; as plantas (sem data) ficam no fim, Piso 2 antes de 10.
  const names = sortDocuments([
    { name: "Planta Piso 10", date: null },
    { name: "Ata 28", date: "2026-04-15" },
    { name: "Planta Piso 2", date: null },
    { name: "Ata 1", date: "2007-07-31" },
    { name: "Ata 29", date: "2026-07-01" },
  ]).map((d) => d.name);
  assertEquals(names, ["Ata 29", "Ata 28", "Ata 1", "Planta Piso 2", "Planta Piso 10"]);
});

Deno.test("documentos com a mesma data ficam por nome", () => {
  const names = sortDocuments([
    { name: "Ata 5 - anexo", date: "2009-02-26" },
    { name: "Ata 5", date: "2009-02-26" },
  ]).map((d) => d.name);
  assertEquals(names, ["Ata 5", "Ata 5 - anexo"]);
});
