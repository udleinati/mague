import { assert, assertEquals } from "@std/assert";
import { applyShape, bankTextMasker, MASK, textMasker } from "./filter.ts";
import type { Shape } from "./shapes.ts";

const same = { text: (t: string) => t, bank: (t: string) => t };
const shape: Shape = {
  id: { text: "Id.", example: "x" },
  nif: { text: "NIF.", example: "2***91", masked: "nif" },
  people: {
    text: "Pessoas.",
    list: true,
    of: {
      name: { text: "Nome.", example: "M***a S***s", masked: "name" },
      email: { text: "Email.", example: "m***s@g***.com", masked: "email" },
      phone: { text: "Telefone.", example: "***", masked: "phone" },
      floor: { text: "Piso.", example: 1 },
    },
  },
};
const none = { names: [], emails: [], phones: [], nifs: [] };
const person = (p: { name?: string; email?: string; phone?: string; nif?: string }) =>
  applyShape({ people: [p] }, shape, same) as { people: Record<string, string>[] };

// Um campo novo na resposta não pode chegar à IA sem alguém o ter revisto.
Deno.test("applyShape: só saem campos descritos, e os pessoais mascarados", () => {
  const out = applyShape(
    {
      id: "a",
      nif: "123456789",
      secret: "x",
      people: [{ name: "Ana Rita", floor: 2, phone: "912345678", nif: "1" }],
    },
    shape,
    same,
  );
  assertEquals(out, {
    id: "a",
    nif: "1***89",
    people: [{ name: "A*** R***a", phone: "***", floor: 2 }],
  });
});

// O início e o fim chegam para reconhecer quem o utilizador nomeia, não para identificar.
Deno.test("applyShape: nome, email e NIF só com o início e o fim; telefone escondido", () => {
  assertEquals(
    person({
      name: "Maria da Conceição Santos",
      email: "maria.santos@gmail.com",
      phone: "+351 912 345 678",
    }).people[0],
    { name: "M***a da C***o S***s", email: "m***s@g***.com", phone: "***" },
  );
  // Um domínio próprio identificava a pessoa: dele só sai a primeira letra e o fim.
  assertEquals(person({ email: "rui@silva-advogados.com.pt" }).people[0].email, "r***@s***.pt");
  assertEquals(applyShape({ nif: "PT 501 234 567" }, shape, same), { nif: "5***67" });
});

Deno.test("applyShape: o número de asteriscos não revela o comprimento", () => {
  assertEquals(person({ name: "Bartolomeu" }).people[0].name, "B***u");
  assertEquals(person({ name: "Bruno" }).people[0].name, "B***o");
  // Com 3 letras, a primeira e a última quase davam o nome todo.
  assertEquals(person({ name: "Rui Sá" }).people[0].name, "R*** S***");
});

// Gravar um texto lido por cima do original é recusado porque tem `***`: não pode faltar.
Deno.test("applyShape: todo o dado pessoal mascarado leva `***`", () => {
  for (const name of ["J", "Zé", "Ana", "D'Almeida", "912345678"]) {
    assert(person({ name }).people[0].name.includes(MASK), name);
  }
  for (const email of ["a@b", "ab@c.pt", "sem-arroba"]) {
    assert(person({ email }).people[0].email.includes(MASK), email);
  }
  assertEquals(applyShape({ nif: "123" }, shape, same), { nif: MASK });
});

// Basta para distinguir as contas; o IBAN inteiro de uma conta pessoal identifica o titular.
Deno.test("applyShape: o IBAN só com o país e os últimos 4", () => {
  const account: Shape = { iban: { text: "IBAN.", example: "PT50***0154", masked: "iban" } };
  assertEquals(applyShape({ iban: "PT50 0002 0123 1234 5678 9015 4" }, account, same), {
    iban: "PT50***0154",
  });
});

// A descrição do banco é quase sempre o nome de quem paga, e vem cortado: nenhuma lista o apanha.
Deno.test("bankTextMasker: só ficam as palavras do banco e dos fornecedores", () => {
  const mask = bankTextMasker({ suppliers: ["Elevadores Exemplo, Lda"], people: [] });
  assertEquals(
    mask("TRF SEPA+ IMEDIATA DE JOSE MANUEL RODRIGUE 625575602"),
    "TRF SEPA+ IMEDIATA DE J***E M***L R***E 6***2",
  );
  assertEquals(
    mask("TRF CRED SEPA+ App P/ ELEVADORES EXEMPLO LDA"),
    "TRF CRED SEPA+ App P/ ELEVADORES EXEMPLO LDA",
  );
  assertEquals(mask("Pagamento quota março"), "Pagamento quota março");
});

Deno.test("bankTextMasker: a palavra de um fornecedor que é nome de alguém fica mascarada", () => {
  const mask = bankTextMasker({
    suppliers: ["Rodrigues & Filhos"],
    people: ["Ana Rodrigues", null],
  });
  assertEquals(mask("TRF DE ANA RODRIGUES"), "TRF DE A*** R***S");
  assertEquals(mask("P/ RODRIGUES FILHOS"), "P/ R***S FILHOS");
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

Deno.test("textMasker: mascara dados pessoais dentro de textos livres", () => {
  const mask = textMasker({
    names: ["Ana Maria Silva", "Ana Maria", null, "Rui"],
    emails: [],
    phones: ["912345678"],
    nifs: ["123456789"],
  });
  assertEquals(mask("Pago por ANA  MARIA silva em março"), "Pago por A***  M***A s***a em março");
  assertEquals(mask("NIF 123 456 789, tel. 912-345-678"), "NIF 1***89, tel. ***");
  assertEquals(mask("Escrever para x.y+z@mail.exemplo.pt."), "Escrever para x***z@m***.pt.");
  // Nomes curtos escondiam pedaços de palavras normais ("Rui" em "ruído").
  assertEquals(mask("Ruído no elevador"), "Ruído no elevador");
});

Deno.test("textMasker: sem dados conhecidos o texto passa igual", () => {
  assertEquals(textMasker(none)("Fatura 2026/118"), "Fatura 2026/118");
});

Deno.test("textMasker: o formato em que o número está gravado não interessa", () => {
  for (const stored of ["912345678", "+351912345678", "+351 912 345 678", "00351 912-345-678"]) {
    const mask = textMasker({ ...none, phones: [stored] });
    for (const written of ["912345678", "912 345 678", "91 234 56 78", "912.345.678"]) {
      assertEquals(mask(`Ligar ${written}.`), "Ligar ***.", `${stored} / ${written}`);
    }
  }
  assertEquals(textMasker({ ...none, nifs: ["PT 501 234 567"] })("NIF 501234567"), "NIF 5***67");
});

Deno.test("textMasker: apanha o nome sem acentos e só com o primeiro e o último", () => {
  const mask = textMasker({ ...none, names: ["João Conceição Araújo"] });
  for (
    const [written, masked] of [
      ["João Conceição Araújo", "J***o C***o A***o"],
      ["joao conceicao araujo", "j***o c***o a***o"],
      ["João Araújo", "J***o A***o"],
      ["JOAO ARAUJO", "J***O A***O"],
    ]
  ) {
    assertEquals(mask(`Pago por ${written}`), `Pago por ${masked}`);
  }
  assertEquals(
    textMasker({ ...none, names: ["Joao Araujo"] })("Pago por João Araújo"),
    "Pago por J***o A***o",
  );
});

// Um texto longo, escrito por qualquer condómino, parava a API para toda a gente.
Deno.test("textMasker: um texto enorme não bloqueia o processo", () => {
  const mask = textMasker({
    names: ["Ana Maria Silva"],
    emails: ["ana@exemplo.pt"],
    phones: ["912345678"],
    nifs: [],
  });
  const start = performance.now();
  for (const piece of ["a", "a.", "9", "ana ", "@", "a@a.", "a@a"]) mask(piece.repeat(200_000));
  const elapsed = performance.now() - start;
  assert(elapsed < 3000, `${elapsed} ms`);
});
