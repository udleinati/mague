import { assert, assertEquals } from "@std/assert";
import { applyShape, textMasker } from "./filter.ts";
import type { Shape } from "./shapes.ts";

const same = (t: string) => t;
const shape: Shape = {
  id: { text: "Id.", example: "x" },
  nif: { text: "NIF.", example: "***", masked: true },
  people: {
    text: "Pessoas.",
    list: true,
    of: {
      name: { text: "Nome.", example: "***", masked: true },
      floor: { text: "Piso.", example: 1 },
    },
  },
};

// Um campo novo na resposta não pode chegar à IA sem alguém o ter revisto.
Deno.test("applyShape: só saem campos descritos, e os pessoais mascarados", () => {
  const out = applyShape(
    {
      id: "a",
      nif: "123456789",
      secret: "x",
      people: [{ name: "Ana", floor: 2, email: "a@b.pt" }],
    },
    shape,
    same,
  );
  assertEquals(out, { id: "a", nif: "***", people: [{ name: "***", floor: 2 }] });
});

Deno.test("applyShape: vazio continua vazio, para a IA saber que não há valor", () => {
  assertEquals(applyShape({ id: "a", nif: null, people: [] }, shape, same), {
    id: "a",
    nif: null,
    people: [],
  });
});

Deno.test("applyShape: um objeto onde se esperava um valor simples não sai", () => {
  assertEquals(applyShape({ id: { email: "a@b.pt" } }, shape, same), { id: null });
  assertEquals(applyShape({ id: [{ email: "a@b.pt" }] }, shape, same), { id: [null] });
});

Deno.test("textMasker: esconde dados pessoais dentro de textos livres", () => {
  const mask = textMasker(["Ana Maria Silva", "Ana Maria", "123456789", "912345678", null, "Rui"]);
  assertEquals(mask("Pago por ANA  MARIA silva em março"), "Pago por *** em março");
  assertEquals(mask("NIF 123 456 789, tel. 912-345-678"), "NIF ***, tel. ***");
  assertEquals(mask("Escrever para x.y+z@mail.exemplo.pt."), "Escrever para ***.");
  // Nomes curtos escondiam pedaços de palavras normais ("Rui" em "ruído").
  assertEquals(mask("Ruído no elevador"), "Ruído no elevador");
});

Deno.test("textMasker: sem dados conhecidos o texto passa igual", () => {
  assertEquals(textMasker([])("Fatura 2026/118"), "Fatura 2026/118");
});

Deno.test("textMasker: o formato em que o número está gravado não interessa", () => {
  for (const stored of ["912345678", "+351912345678", "+351 912 345 678", "00351 912-345-678"]) {
    const mask = textMasker([stored]);
    for (const written of ["912345678", "912 345 678", "91 234 56 78", "912.345.678"]) {
      assertEquals(mask(`Ligar ${written}.`), "Ligar ***.", `${stored} / ${written}`);
    }
  }
  assertEquals(textMasker(["PT 501 234 567"])("NIF 501234567"), "NIF ***");
});

Deno.test("textMasker: apanha o nome sem acentos e só com o primeiro e o último", () => {
  const mask = textMasker(["João Conceição Araújo"]);
  for (
    const written of [
      "João Conceição Araújo",
      "joao conceicao araujo",
      "João Araújo",
      "JOAO ARAUJO",
    ]
  ) {
    assertEquals(mask(`Pago por ${written}`), "Pago por ***");
  }
  assertEquals(textMasker(["Joao Araujo"])("Pago por João Araújo"), "Pago por ***");
});

// Um texto longo, escrito por qualquer condómino, parava a API para toda a gente.
Deno.test("textMasker: um texto enorme não bloqueia o processo", () => {
  const mask = textMasker(["Ana Maria Silva", "912345678", "ana@exemplo.pt"]);
  const start = performance.now();
  for (const piece of ["a", "a.", "9", "ana ", "@", "a@a.", "a@a"]) mask(piece.repeat(200_000));
  const elapsed = performance.now() - start;
  assert(elapsed < 3000, `${elapsed} ms`);
});
