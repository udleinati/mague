// API keys para IA (ADR 0042), de ponta a ponta: o que a key abre, o que recusa e o que
// nunca mostra. Dois condomínios com dados marcados provam que um não vê o outro.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { apiV1 } from "$api/modules/router.ts";
import { bodyExample } from "$api/libs/api_key/docs.ts";
import { API_KEY_BASE_PATH, API_KEY_ROUTES, responseShape } from "$api/libs/api_key/routes.ts";
import type { Shape } from "$api/libs/api_key/shapes.ts";
import { loginAs, loginAsSuper } from "./_helpers/auth.ts";
import { deleteTestUser, seedTestUser, sqlExec } from "./_helpers/db.ts";

const BASE_URL = "http://localhost:3000";
const PANEL_URL = "http://localhost:3400";
const PASS = "admin-pass-12345";
const MARK_B = "SEGREDO_DO_B";
const PERSON = {
  name: "Zulmira Testes Quaresma",
  email: "zulmira.quaresma@exemplo.pt",
  // Com indicativo, como está gravado muitas vezes; nos textos escreve-se sem ele.
  phone: "+351 919 191 919",
  nif: "298765432",
};
// Sai tal como foi enviado: a key descarrega o ficheiro, e o nome vem com ele.
const FILE_NAME = "Fatura_Zulmira_Quaresma.png";
const SUPPLIER_CONTACT = "Abílio Testes Brandão";

const EXPENSE = {
  kind: "payable",
  description: "Limpeza - março",
  amountCents: 12345,
  issueDate: "2026-03-05",
  invoiceNumber: "FT 2026/77",
};

type Headers = Record<string, string>;
interface Tenant {
  cid: string;
  userId: string;
  email: string;
  session: Headers;
  ids: Record<string, string>;
}

// deno-lint-ignore no-explicit-any
type Reply = { status: number; body: any; text: string; headers: globalThis.Headers };

async function call(
  method: string,
  path: string,
  headers: Headers,
  body?: unknown,
  baseUrl = BASE_URL,
): Promise<Reply> {
  const isJson = body !== undefined && !(body instanceof FormData);
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...headers, ...(isJson && { "Content-Type": "application/json" }) },
    body: isJson ? JSON.stringify(body) : body as FormData | undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch { /* resposta sem JSON */ }
  return { status: res.status, body: json, text, headers: res.headers };
}

const bearer = (key: string): Headers => ({ Authorization: `Bearer ${key}` });
const condo = (cid: string, path: string) => `/v1/admin/condominiums/${cid}${path}`;
const fill = (path: string, ids: Record<string, string>) =>
  path.replace(/:(\w+)/g, (_, name) => ids[name] ?? "x");

/** PNG cinzento com ruído: não comprime, como a foto de um telemóvel. */
function noisePng(width: number, height: number): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [size, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8);
  const rows = randomBytes((width + 1) * height);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return new Uint8Array(Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", Buffer.alloc(0)),
  ]));
}

function fileForm(
  bytes: Uint8Array<ArrayBuffer> = noisePng(8, 8),
  name = FILE_NAME,
  type = "image/png",
): FormData {
  const form = new FormData();
  form.set("file", new File([bytes], name, { type }));
  return form;
}

async function docker(...args: string[]): Promise<string> {
  const out = await new Deno.Command("docker", { args, stdout: "piped", stderr: "piped" }).output();
  return new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr);
}

/** Zera o contador do minuto: os testes fazem mais de 60 chamadas. */
async function resetCalls(keyId: string): Promise<void> {
  const minute = Math.floor(Date.now() / 60000);
  await docker(
    "exec",
    "mague-valkey",
    "valkey-cli",
    "DEL",
    ...[minute - 1, minute, minute + 1].map((m) => `api_key_calls:${keyId}:${m}`),
  );
}

async function createKey(t: Tenant, access: "read" | "write", name = `key ${access}`) {
  const r = await call("POST", condo(t.cid, "/api_keys"), t.session, {
    name,
    access,
    password: PASS,
  });
  assertEquals(r.status, 201, r.text);
  return r.body.data as { id: string; key: string; last4: string };
}

async function seedTenant(label: string, text: string): Promise<Tenant> {
  const superHeaders = await loginAsSuper();
  const userId = `usr_aikey_${label}`;
  const email = `${userId}@test.pt`;
  const created = await call("POST", "/v1/super/condominiums", superHeaders, {
    name: `AI Key ${label}`,
  });
  const cid = created.body.data.id;
  await sqlExec(`DELETE FROM core.api_key WHERE user_id = '${userId}'`);
  await sqlExec(`DELETE FROM core.manager WHERE user_id = '${userId}'`);
  await deleteTestUser(userId);
  await seedTestUser({ id: userId, email, password: PASS });
  await sqlExec(`INSERT INTO core.manager (condominium_id, user_id, is_active)
    VALUES ('${cid}', '${userId}', true)`);
  const session = await loginAs(email, PASS);

  const post = async (path: string, body: unknown) => {
    const r = await call("POST", condo(cid, path), session, body);
    assert(r.status < 300, `${path}: ${r.status} ${r.text}`);
    return r.body.data.id as string;
  };
  const ids: Record<string, string> = {};
  ids.unitId = await post("/units", { designation: "A", permillage: 1000, description: text });
  const occupantId = `occ_${crypto.randomUUID().slice(0, 8)}`;
  await sqlExec(`
    INSERT INTO core.occupant (id, condominium_id, name, email, phone, nif)
    VALUES ('${occupantId}', '${cid}', '${PERSON.name}', '${PERSON.email}', '${PERSON.phone}',
            '${PERSON.nif}');
    INSERT INTO core.unit_occupant (unit_id, occupant_id, relationship_type, start_date)
    VALUES ('${ids.unitId}', '${occupantId}', 'owner', '2020-01-01')`);
  ids.accountId = await post("/chart_of_accounts", {
    code: `9.${label === "a" ? 1 : 2}`,
    name: `Rubrica ${text}`,
    type: "expense",
  });
  ids.supplierId = await post("/suppliers", {
    name: `Fornecedor ${text}`,
    nif: PERSON.nif,
    contactName: SUPPLIER_CONTACT,
    notes: "Falar com Abilio Brandao",
    contactEmail: PERSON.email,
    contactPhone: PERSON.phone,
  });
  ids.chargeId = await post("/charges", {
    kind: "payable",
    description: `Despesa ${text}`,
    issueDate: "2026-03-01",
    competencePeriod: "2026-03-01",
    amountCents: 1000,
    supplierId: ids.supplierId,
    accountId: ids.accountId,
    note: `Adiantado por ${PERSON.name.toUpperCase()}, NIF 298 765 432, ${PERSON.email}`,
  });
  await post(`/charges/${ids.chargeId}/attachments`, fileForm());
  ids.bankAccountId = await post("/bank-accounts", {
    bankName: `Banco ${text}`,
    iban: "PT50000201231234567890154",
    accountName: `Conta ${text}`,
    accountHolder: PERSON.name,
  });
  // No extrato vem o nome e o NIF de quem paga: é o que a máscara do banco tem de apanhar.
  ids.id = await post("/bank_transactions", {
    bankAccountId: ids.bankAccountId,
    transactionDate: "2026-03-05",
    amount: -1000,
    description:
      `TRF SEPA+ IMEDIATA P/ FORNECEDOR ${text.toUpperCase()} DE ${PERSON.name.toUpperCase()} ${PERSON.nif}`,
    notes: `Conferido por ${PERSON.name}`,
  });
  await post("/settlements", {
    settlementType: "bank_reconciliation",
    debitChargeId: ids.chargeId,
    bankTransactionId: ids.id,
    amount: 1000,
    settlementDate: "2026-03-05",
    notes: `Pago a ${SUPPLIER_CONTACT}`,
  });
  ids.occupantId = occupantId;
  ids.unitOccupantId = await sqlExec(
    `SELECT id FROM core.unit_occupant WHERE occupant_id = '${occupantId}'`,
  );
  // Três pagamentos da quota: um com recibo, um por emitir e um dispensado.
  const quota = await post("/charges", {
    kind: "receivable",
    unitId: ids.unitId,
    chargeType: "quota",
    description: `Quota ${text}`,
    issueDate: "2026-03-01",
    competencePeriod: "2026-03-01",
    amountCents: 3000,
  });
  const deposits: string[] = [];
  for (const day of ["10", "11", "12"]) {
    const deposit = await post("/bank_transactions", {
      bankAccountId: ids.bankAccountId,
      transactionDate: `2026-03-${day}`,
      amount: 1000,
      description: `TRF SEPA DE ${PERSON.name.toUpperCase()}`,
    });
    await post("/settlements", {
      settlementType: "bank_reconciliation",
      debitChargeId: quota,
      bankTransactionId: deposit,
      amount: 1000,
      settlementDate: `2026-03-${day}`,
    });
    deposits.push(deposit);
  }
  const emitted = await call("POST", condo(cid, "/receipts"), session, {
    bankTransactionId: deposits[0],
    unitId: ids.unitId,
  });
  assert(emitted.status < 300, `/receipts: ${emitted.status} ${emitted.text}`);
  ids.receiptId = emitted.body.data.receiptId;
  const skipped = await call("POST", condo(cid, "/receipts/skip"), session, {
    bankTransactionId: deposits[2],
    unitId: ids.unitId,
    reason: `Recibo em papel para ${PERSON.name}`,
  });
  assert(skipped.status < 300, `/receipts/skip: ${skipped.status} ${skipped.text}`);
  const policy = fileForm();
  policy.set("validFrom", "2026-01-01");
  policy.set("validTo", "2026-12-31");
  ids.policyId = await post(`/units/${ids.unitId}/insurance`, policy);
  ids.assemblyId = await post("/assemblies", {
    type: "ordinary",
    scheduledAt: "2026-03-20T18:00:00Z",
    location: `Sala ${text}`,
    notes: `Convocar ${PERSON.name}`,
  });
  const scheduled = await call("PATCH", condo(cid, `/assemblies/${ids.assemblyId}`), session, {
    status: "scheduled",
  });
  assert(scheduled.status < 300, `marcar a assembleia: ${scheduled.status} ${scheduled.text}`);
  await post(`/assemblies/${ids.assemblyId}/attendees`, {
    unitId: ids.unitId,
    occupantId,
    permillageAtMeeting: 1000,
    isProxy: true,
    proxyHolderExternalName: SUPPLIER_CONTACT,
  });
  await post(`/assemblies/${ids.assemblyId}/attachments`, fileForm());
  ids.folderId = await post("/document-folders", {
    name: `Pasta ${text}`,
    note: `Arrumada por ${PERSON.name}`,
  });
  ids.documentId = await post(`/document-folders/${ids.folderId}/documents`, fileForm());
  const named = await call("PATCH", condo(cid, `/documents/${ids.documentId}`), session, {
    name: `Documento ${text}`,
    note: `Entregue por ${PERSON.name}`,
  });
  assert(named.status < 300, `nome do documento: ${named.status} ${named.text}`);
  await post(`/units/${ids.unitId}/payment-plans`, {
    notes: "50 euros por mês",
    internalNotes: `Combinado com ${PERSON.name}`,
    endDate: "2026-12-31",
  });
  await post("/fcr-transfers", {
    direction: "to_fcr",
    amountCents: 100,
    date: "2026-03-10",
    reason: `Reforço pedido por ${PERSON.name}`,
  });
  await post("/recurring_templates", {
    kind: "payable",
    description: `Contrato ${text}`,
    amount: 500,
    supplierId: ids.supplierId,
    accountId: ids.accountId,
    intervalType: "monthly",
    startDate: "2026-01-01",
    nextRunDate: "2099-01-01",
  });
  ids.budgetId = await post("/budgets", { year: 2026, notes: `Orçamento ${text}` });
  ids.lineId = await post(`/budgets/${ids.budgetId}/lines`, {
    accountId: ids.accountId,
    annualAmount: 120000,
    notes: text,
  });
  ids.ticketId = await post("/tickets", {
    title: `Ocorrência ${text}`,
    category: "lighting",
    unitId: ids.unitId,
    description: `Ligar a ${PERSON.name} para 919191919 ou ao ${SUPPLIER_CONTACT}`,
  });
  await call("POST", condo(cid, `/tickets/${ids.ticketId}/comments`), session, {
    comment: `Comentário ${text}`,
    isInternal: true,
  });
  ids.pathologyId = await post("/pathologies", {
    title: `Patologia ${text}`,
    category: "crack",
    unitIds: [ids.unitId],
  });
  ids.itemId = await post("/inspection-items", {
    name: `Vistoria ${text}`,
    validityMonths: 24,
    notes: text,
  });
  const inspection = await call(
    "POST",
    condo(cid, `/inspection-items/${ids.itemId}/inspections`),
    session,
    { doneDate: "2026-01-15", supplierId: ids.supplierId, notes: text },
  );
  assert(inspection.status < 300, inspection.text);
  ids.inspectionId = inspection.body.data.id;
  return { cid, userId, email, session, ids };
}

/** Segunda API com outra configuração, contra a mesma BD. */
async function withApi(
  port: number,
  env: Record<string, string>,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const child = new Deno.Command("deno", {
    args: ["run", "-A", "src/apps/api/main.ts"],
    env: { ...env, PORT: String(port) },
    stdout: "null",
    stderr: "null",
  }).spawn();
  const baseUrl = `http://localhost:${port}`;
  try {
    for (let i = 0; i < 60; i++) {
      const up = await fetch(`${baseUrl}/health`).then(async (r) => {
        await r.body?.cancel();
        return r.ok;
      }).catch(() => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await run(baseUrl);
  } finally {
    child.kill("SIGKILL");
    await child.status;
  }
}

describe("API key para IA", () => {
  let a: Tenant;
  let b: Tenant;
  let read: { id: string; key: string; last4: string };
  let write: { id: string; key: string; last4: string };

  it("setup: dois condomínios com dados, uma key de cada nível em A", async () => {
    a = await seedTenant("a", "do A");
    b = await seedTenant("b", MARK_B);
    read = await createKey(a, "read");
    write = await createKey(a, "write");
  });

  it("a BD só guarda o hash, e a key não volta a aparecer", async () => {
    const row = await sqlExec(
      `SELECT row_to_json(k)::text FROM core.api_key k WHERE id = '${read.id}'`,
    );
    assert(!row.includes(read.key) && !row.includes(read.key.replace("mague_key_", "")));
    const list = await call("GET", condo(a.cid, "/api_keys"), a.session);
    assert(!list.text.includes(read.key));
    assert(!list.text.includes("keyHash") && !list.text.includes("key_hash"));
    assertEquals(
      list.body.data.keys.find((k: { id: string }) => k.id === read.id).last4,
      read.key.slice(-4),
    );
  });

  it("todas as leituras abertas respondem, com os campos documentados e sem dados pessoais", async () => {
    // Campos que existem na resposta completa têm de sair para a key, e mais nenhum.
    const compare = (raw: unknown, out: unknown, shape: Shape, at: string): void => {
      if (Array.isArray(raw)) {
        return raw.forEach((v, i) => compare(v, (out as unknown[])[i], shape, `${at}[]`));
      }
      if (raw === null || typeof raw !== "object") return;
      const rawKeys = Object.keys(raw);
      assertEquals(Object.keys(out as object).sort(), Object.keys(shape).sort(), at);
      for (const [key, field] of Object.entries(shape)) {
        assert(rawKeys.includes(key), `${at}.${key} documentado mas a API não o devolve`);
        const value = (raw as Record<string, unknown>)[key];
        const sent = (out as Record<string, unknown>)[key];
        if (field.masked) {
          const masked = value === null
            ? sent === null
            : String(sent).includes("***") && sent !== value;
          assert(masked, `${at}.${key}: ${sent}`);
        }
        if (field.of) compare(value, sent, field.of, `${at}.${key}`);
      }
    };
    for (const r of API_KEY_ROUTES.filter((r) => r.method === "GET" && !r.download)) {
      const path = condo(a.cid, fill(r.path, a.ids));
      const viaKey = await call("GET", path, bearer(read.key));
      assertEquals(viaKey.status, 200, `${r.path}: ${viaKey.text}`);
      const viaSession = await call("GET", path, a.session);
      compare(viaSession.body.data, viaKey.body.data, responseShape(r), r.path);
      const lower = viaKey.text.toLowerCase();
      const personal = [
        ...Object.values(PERSON),
        "298 765 432",
        "919191919",
        SUPPLIER_CONTACT,
        "Abilio Brandao",
        a.email,
      ];
      for (const v of personal) {
        assert(!lower.includes(v.toLowerCase()), `${r.path} mostra ${v}`);
      }
      assert(!viaKey.text.includes(MARK_B), `${r.path} mostra dados do outro condomínio`);
    }
    const charge = await call("GET", condo(a.cid, `/charges/${a.ids.chargeId}`), bearer(read.key));
    assertEquals(
      charge.body.data.note,
      "Adiantado por Z***A T***S Q***A, NIF 2***32, z***a@e***.pt",
    );
    // O nome do ficheiro diz à IA o que vai abrir.
    for (
      const list of [
        `/charges/${a.ids.chargeId}/attachments`,
        `/assemblies/${a.ids.assemblyId}/attachments`,
      ]
    ) {
      const files = await call("GET", condo(a.cid, list), bearer(read.key));
      assertEquals(files.body.data.map((f: { filename: string }) => f.filename), [FILE_NAME]);
    }
    const folder = await call(
      "GET",
      condo(a.cid, `/document-folders/${a.ids.folderId}`),
      bearer(read.key),
    );
    assertEquals(folder.body.data.documents.map((d: { filename: string }) => d.filename), [
      FILE_NAME,
    ]);
    const doc = await call("GET", condo(a.cid, `/documents/${a.ids.documentId}`), bearer(read.key));
    assertEquals(doc.body.data.filename, FILE_NAME);
  });

  it("as keys descarregam o ficheiro inteiro, da própria API, e cada descarga fica registada", async () => {
    // Uma ata digitalizada de 11 MB.
    const pdf = new Uint8Array(11 * 1024 * 1024);
    pdf.set(randomBytes(pdf.length));
    pdf.set(new TextEncoder().encode("%PDF-1.4\n"));
    const name = "Ata_n_1_assembleia_2009.pdf";
    const sent = await call(
      "POST",
      condo(a.cid, `/document-folders/${a.ids.folderId}/documents`),
      a.session,
      fileForm(pdf, name, "application/pdf"),
    );
    assert(sent.status < 300, sent.text);
    const documentId = sent.body.data.id as string;
    assertEquals(sent.body.data.name, "Ata n 1 assembleia 2009");
    const attachmentId = await sqlExec(`SELECT id FROM core.attachment
      WHERE entity_type = 'document' AND entity_id = '${documentId}' AND deleted_at IS NULL`);
    const path = condo(a.cid, `/documents/${documentId}/file`);
    const sha = async (bytes: Uint8Array<ArrayBuffer>) =>
      Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
    // Sem seguir redireções: um 302 para o armazenamento passava despercebido.
    const download = async (url: string, headers: Headers) => {
      const res = await fetch(url, { headers, redirect: "manual" });
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { res, bytes };
    };
    const logged = () =>
      sqlExec(
        `SELECT count(*) FROM audit.api_key_download WHERE attachment_id = '${attachmentId}'`,
      );
    const sameHeaders = [
      "content-type",
      "content-length",
      "content-disposition",
      "x-content-type-options",
      "content-security-policy",
    ];

    const viaSession = await download(`${BASE_URL}${path}`, a.session);
    assertEquals(viaSession.res.status, 200);
    assertEquals(await logged(), "0", "a aplicação não conta como descarga por key");

    for (const key of [read, write]) {
      await resetCalls(key.id);
      const detail = await call("GET", condo(a.cid, `/documents/${documentId}`), bearer(key.key));
      const file = detail.body.data;
      assertEquals([file.filename, file.mimeType, file.fileSize], [
        name,
        "application/pdf",
        pdf.length,
      ]);

      const { res, bytes } = await download(`${BASE_URL}${path}`, bearer(key.key));
      assertEquals(res.status, 200, `key ${key.id}`);
      assertEquals(res.headers.get("location"), null);
      assertEquals(res.headers.get("content-type"), "application/pdf");
      assertEquals(res.headers.get("content-length"), String(file.fileSize));
      assertEquals(res.headers.get("content-disposition"), `inline; filename="${name}"`);
      assertEquals(bytes.length, file.fileSize);
      assertEquals(await sha(bytes), await sha(pdf));
      // O mesmo serviço da aplicação: os mesmos cabeçalhos e os mesmos bytes.
      for (const h of sameHeaders) {
        assertEquals(res.headers.get(h), viaSession.res.headers.get(h), h);
      }
      assertEquals(await sha(viaSession.bytes), await sha(pdf));
    }

    // Regista o ficheiro que saiu, mesmo sem o id dele no endereço.
    const rows = JSON.parse(
      await sqlExec(`SELECT json_agg(r ORDER BY id)::text FROM (
      SELECT id, condominium_id, entity_type, entity_id, attachment_id,
             actor->>'user_id' AS user_id, actor->>'api_key_id' AS api_key_id,
             created_at > now() - interval '5 minutes' AS recent
        FROM audit.api_key_download WHERE attachment_id = '${attachmentId}') r`),
    );
    assertEquals(
      rows.map((r: Record<string, unknown>) => ({ ...r, id: undefined })),
      [read, write].map((key) => ({
        id: undefined,
        condominium_id: a.cid,
        entity_type: "document",
        entity_id: documentId,
        attachment_id: attachmentId,
        user_id: a.userId,
        api_key_id: key.id,
        recent: true,
      })),
    );

    // Assembleias e despesas: a mesma descarga, registada com a entidade certa.
    for (
      const [entity, parent] of [
        ["assembly", `/assemblies/${a.ids.assemblyId}`],
        ["charge", `/charges/${a.ids.chargeId}`],
      ]
    ) {
      const [file] = (await call("GET", condo(a.cid, `${parent}/attachments`), bearer(read.key)))
        .body.data;
      const url = `${BASE_URL}${condo(a.cid, `${parent}/attachments/${file.id}`)}`;
      const viaKey = await download(url, bearer(read.key));
      const viaApp = await download(url, a.session);
      assertEquals(viaKey.res.status, 200, entity);
      assertEquals(viaKey.res.headers.get("content-type"), file.mimeType);
      assertEquals(viaKey.bytes.length, file.fileSize);
      assertEquals(await sha(viaKey.bytes), await sha(viaApp.bytes));
      assertEquals(
        await sqlExec(`SELECT entity_type || ' ' || entity_id FROM audit.api_key_download
          WHERE attachment_id = '${file.id}'`),
        `${entity} ${parent.split("/")[2]}`,
      );
    }

    // Documento de outro condomínio, ou id de outro registo: 404 como um que não existe.
    await resetCalls(read.id);
    const unknown = await call("GET", condo(a.cid, "/documents/nao_existe/file"), bearer(read.key));
    assertEquals([unknown.status, unknown.body.error.code], [404, "NOT_FOUND"]);
    for (const wrong of [b.ids.documentId, a.ids.assemblyId]) {
      const r = await call("GET", condo(a.cid, `/documents/${wrong}/file`), bearer(read.key));
      assertEquals(r.text, unknown.text);
    }
    const otherCondo = await call(
      "GET",
      condo(b.cid, `/documents/${b.ids.documentId}/file`),
      bearer(read.key),
    );
    assertEquals([otherCondo.status, otherCondo.body.error.code], [404, "NOT_FOUND"]);
    assertEquals(
      await sqlExec(`SELECT count(*) FROM audit.api_key_download WHERE entity_type = 'document'
        AND entity_id IN ('${b.ids.documentId}', '${a.ids.assemblyId}', 'nao_existe')`),
      "0",
      "uma descarga recusada não fica registada",
    );

    // A aplicação web descarrega como antes, pelo painel.
    const panel = await fetch(`${PANEL_URL}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ identifier: a.email, password: PASS }).toString(),
      redirect: "manual",
    });
    await panel.body?.cancel();
    const cookie = (panel.headers.get("set-cookie") ?? "").match(/token=([^;]+)/)![1];
    const viaPanel = await download(
      `${PANEL_URL}/admin/c/${a.cid}/documents/${documentId}/file`,
      { Cookie: `token=${cookie}` },
    );
    assertEquals(viaPanel.res.status, 200);
    for (const h of ["content-type", "content-length", "content-disposition"]) {
      assertEquals(viaPanel.res.headers.get(h), viaSession.res.headers.get(h), h);
    }
    assertEquals(await sha(viaPanel.bytes), await sha(pdf));
    assertEquals(await logged(), "2");

    const removed = await call("DELETE", condo(a.cid, `/documents/${documentId}`), a.session);
    assert(removed.status < 300, removed.text);
  });

  it("um ficheiro de 25 MB chega inteiro, numa só chamada", async () => {
    const pdf = new Uint8Array(25 * 1024 * 1024);
    pdf.set(randomBytes(pdf.length));
    pdf.set(new TextEncoder().encode("%PDF-1.4\n"));
    // A aplicação aceita até 20 MB: o ficheiro entra por uma API com o limite mais alto, a
    // guardar onde a API dos testes lê.
    const bucket = (await docker("exec", "mague-api", "printenv", "S3_BUCKET")).trim();
    let documentId = "";
    await withApi(3974, { UPLOAD_MAX_MB: "30", S3_BUCKET: bucket }, async (url) => {
      const sent = await call(
        "POST",
        condo(a.cid, `/document-folders/${a.ids.folderId}/documents`),
        a.session,
        fileForm(pdf, "Ata grande.pdf", "application/pdf"),
        url,
      );
      assert(sent.status < 300, sent.text);
      documentId = sent.body.data.id;
    });
    await resetCalls(read.id);
    const started = Date.now();
    const res = await fetch(`${BASE_URL}${condo(a.cid, `/documents/${documentId}/file`)}`, {
      headers: bearer(read.key),
      redirect: "manual",
    });
    const bytes = new Uint8Array(await res.arrayBuffer());
    assertEquals(res.status, 200);
    assertEquals(res.headers.get("content-length"), String(pdf.length));
    assertEquals(bytes.length, pdf.length);
    assertEquals(Buffer.compare(Buffer.from(bytes), Buffer.from(pdf)), 0);
    assert(Date.now() - started < 30_000, `${Date.now() - started} ms`);
    const removed = await call("DELETE", condo(a.cid, `/documents/${documentId}`), a.session);
    assert(removed.status < 300, removed.text);
  });

  // A máscara protege o que vai para a empresa da IA; quem entra no painel vê tudo.
  it("só a key recebe os dados mascarados: com sessão saem inteiros", async () => {
    const unit = condo(a.cid, `/units/${a.ids.unitId}`);
    const occupant = (r: { body: { data: { occupants: { occupant: unknown }[] } } }) =>
      r.body.data.occupants[0].occupant as Record<string, string>;
    const viaKey = occupant(await call("GET", unit, bearer(read.key)));
    assertEquals({ ...viaKey, id: "" }, {
      id: "",
      name: "Z***a T***s Q***a",
      email: "z***a@e***.pt",
      phone: "***",
      nif: "2***32",
    });
    const viaSession = occupant(await call("GET", unit, a.session));
    for (const [key, value] of Object.entries(PERSON)) assertEquals(viaSession[key], value, key);
    const charge = await call("GET", condo(a.cid, `/charges/${a.ids.chargeId}`), a.session);
    assertStringIncludes(charge.body.data.note, `${PERSON.name.toUpperCase()}, NIF 298 765 432`);
  });

  it("banco: o movimento diz o que pagou, e os nomes de quem paga vêm mascarados", async () => {
    const tx = await call("GET", condo(a.cid, `/bank_transactions/${a.ids.id}`), bearer(read.key));
    const masked = "TRF SEPA+ IMEDIATA P/ FORNECEDOR DO A DE Z***A T***S Q***A 2***2";
    assertEquals([tx.body.data.description, tx.body.data.notes], [
      masked,
      "Conferido por Z***a T***s Q***a",
    ]);
    const paid = await call(
      "GET",
      condo(a.cid, `/settlements?bankTransactionId=${a.ids.id}`),
      bearer(read.key),
    );
    type Link = {
      amount: number;
      status: string;
      notes: string;
      debitCharge: { id: string };
      bankTransaction: { description: string };
    };
    assertEquals(
      paid.body.data.map((l: Link) => [l.debitCharge.id, l.amount, l.status, l.notes]),
      [[a.ids.chargeId, 1000, "active", "Pago a A***o T***s B***o"]],
    );
    assertEquals(paid.body.data[0].bankTransaction.description, masked);
    const [account] =
      (await call("GET", condo(a.cid, "/bank-accounts/with-stats"), bearer(read.key)))
        .body.data;
    assertEquals([account.iban, account.accountHolder], ["PT50***0154", "Z***a T***s Q***a"]);
    // Com sessão sai tudo inteiro, como no painel.
    const viaSession = await call("GET", condo(a.cid, `/bank_transactions/${a.ids.id}`), a.session);
    assertStringIncludes(
      viaSession.body.data.description,
      `${PERSON.name.toUpperCase()} 298765432`,
    );
  });

  it("outro condomínio: 404 igual ao de um que não existe, em todas as rotas abertas", async () => {
    await resetCalls(write.id);
    const before = await sqlExec(`SELECT md5(string_agg(x, '|')) FROM (
      SELECT row_to_json(t)::text x FROM core.ticket t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.pathology t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.inspection t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.inspection_item t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.budget t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM finance.charge t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.attachment t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.budget_line t WHERE budget_id = '${b.ids.budgetId}'
      ORDER BY 1) s`);
    for (const r of API_KEY_ROUTES) {
      const body = r.body && (r.method === "PATCH" ? { notes: "x", title: "x" } : bodyExample(r));
      const allowed = r.upload
        ? fileForm()
        : body && Object.fromEntries(Object.entries(body).filter(([k]) => k in r.body!));
      // Condomínio B no endereço, com ids que existem em B.
      const other = await call(
        r.method,
        condo(b.cid, fill(r.path, b.ids)),
        bearer(write.key),
        allowed,
      );
      const missing = await call(
        r.method,
        condo("nao_existe", fill(r.path, b.ids)),
        bearer(write.key),
        allowed,
      );
      assertEquals(other.status, 404, `${r.method} ${r.path}: ${other.text}`);
      assertEquals(other.text, missing.text);

      // Condomínio A no endereço, com ids de B.
      if (r.path.includes(":")) {
        const crossed = await call(
          r.method,
          condo(a.cid, fill(r.path, b.ids)),
          bearer(write.key),
          allowed,
        );
        const unknown = await call(
          r.method,
          condo(a.cid, fill(r.path, {})),
          bearer(write.key),
          allowed,
        );
        assertEquals(crossed.status, 404, `${r.method} ${r.path}: ${crossed.text}`);
        assertEquals(crossed.text, unknown.text);
      }
      await resetCalls(write.id);
    }
    const after = await sqlExec(`SELECT md5(string_agg(x, '|')) FROM (
      SELECT row_to_json(t)::text x FROM core.ticket t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.pathology t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.inspection t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.inspection_item t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.budget t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM finance.charge t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.attachment t WHERE condominium_id = '${b.cid}'
      UNION ALL SELECT row_to_json(t)::text FROM core.budget_line t WHERE budget_id = '${b.ids.budgetId}'
      ORDER BY 1) s`);
    assertEquals(after, before, "uma key de A alterou dados de B");
  });

  it("ids de outro condomínio no corpo do pedido são recusados", async () => {
    await resetCalls(write.id);
    const cases: [string, string, unknown][] = [
      ["POST", "/tickets", { title: "x", category: "other", unitId: b.ids.unitId }],
      ["POST", "/pathologies", { title: "x", category: "other", unitIds: [b.ids.unitId] }],
      ["PATCH", `/pathologies/${a.ids.pathologyId}`, { unitIds: [b.ids.unitId] }],
      ["POST", `/inspection-items/${a.ids.itemId}/inspections`, {
        doneDate: "2026-01-15",
        supplierId: b.ids.supplierId,
      }],
      ["PATCH", `/inspection-items/${a.ids.itemId}/inspections/${a.ids.inspectionId}`, {
        supplierId: b.ids.supplierId,
      }],
      ["POST", `/inspection-items/${b.ids.itemId}/inspections`, { doneDate: "2026-01-15" }],
      ["POST", "/charges", { ...EXPENSE, supplierId: b.ids.supplierId }],
      ["POST", "/charges", { ...EXPENSE, accountId: b.ids.accountId }],
      ["POST", "/suppliers", { name: "x", accountId: b.ids.accountId }],
      ["POST", "/budgets", { year: 2026, parentBudgetId: b.ids.budgetId, installments: 2 }],
      ["POST", `/budgets/${a.ids.budgetId}/lines`, {
        accountId: b.ids.accountId,
        annualAmount: 1,
      }],
      ["PATCH", `/budgets/${b.ids.budgetId}/lines/${b.ids.lineId}`, { annualAmount: 1 }],
      ["PATCH", `/budgets/${a.ids.budgetId}/lines/${b.ids.lineId}`, { annualAmount: 1 }],
    ];
    for (const [method, path, body] of cases) {
      const r = await call(method, condo(a.cid, path), bearer(write.key), body);
      assert(r.status >= 400 && r.status < 500, `${method} ${path}: ${r.status} ${r.text}`);
      assert(!r.text.includes(MARK_B));
    }
  });

  it("403 em todas as rotas da API que não estão na lista", async () => {
    const open = new Set(API_KEY_ROUTES.map((r) => `${r.method} ${API_KEY_BASE_PATH}${r.path}`));
    const closed = [
      ...new Map(
        apiV1.routes
          .filter((r) => r.method !== "ALL")
          .map((r) => [`${r.method} /v1${r.path}`, { method: r.method, path: `/v1${r.path}` }]),
      ).entries(),
    ].filter(([name]) => !open.has(name));
    // Se isto descer muito, a lista de rotas deixou de ser lida e o teste não prova nada.
    assert(closed.length > 200, `só ${closed.length} rotas`);
    assert(closed.some(([, r]) => r.method === "DELETE"));
    let i = 0;
    for (const [name, r] of closed) {
      if (i++ % 50 === 0) await resetCalls(write.id);
      const path = r.path.replace(":cid", a.cid).replace(
        /:(\w+)(\{[^}]*\})?/g,
        (_, n) => a.ids[n] ?? "x",
      );
      const hasBody = r.method !== "GET" && r.method !== "DELETE";
      const reply = await call(r.method, path, bearer(write.key), hasBody ? {} : undefined);
      assertEquals(reply.status, 403, `${name}: ${reply.status} ${reply.text}`);
      assertEquals(reply.body.error.code, "ROUTE_NOT_ALLOWED", name);
    }
    await resetCalls(write.id);
    for (const method of ["DELETE", "PUT", "HEAD"]) {
      const r = await call(method, condo(a.cid, `/tickets/${a.ids.ticketId}`), bearer(write.key));
      assertEquals(r.status, 403, method);
    }
    assertEquals((await call("GET", "/v1/nada", bearer(write.key))).status, 403);
  });

  it("key de leitura: recusada em todas as escritas", async () => {
    await resetCalls(read.id);
    for (const r of API_KEY_ROUTES.filter((r) => r.method !== "GET")) {
      const reply = await call(
        r.method,
        condo(a.cid, fill(r.path, a.ids)),
        bearer(read.key),
        r.upload ? fileForm() : bodyExample(r),
      );
      assertEquals(reply.status, 403, `${r.method} ${r.path}`);
      assertEquals(reply.body.error.code, "READ_ONLY_KEY");
    }
  });

  it("os exemplos de escrita da documentação são aceites, e fica registado quem escreveu", async () => {
    await resetCalls(write.id);
    for (const r of API_KEY_ROUTES.filter((r) => r.method !== "GET")) {
      // Os ids dos exemplos trocam-se pelos reais, como a IA faz.
      const body = r.upload ? fileForm() : Object.fromEntries(
        Object.entries(bodyExample(r)).map(([k, v]) => [
          k,
          k === "unitIds" ? [a.ids.unitId] : (k in a.ids ? a.ids[k] : v),
        ]),
      );
      const reply = await call(
        r.method,
        condo(a.cid, fill(r.path, a.ids)),
        bearer(write.key),
        body,
      );
      assertEquals(reply.status, r.method === "POST" ? 201 : 200, `${r.path}: ${reply.text}`);
      if (r.upload) {
        const list = await call("GET", condo(a.cid, fill(r.path, a.ids)), bearer(write.key));
        const saved = list.body.data.find((x: { id: string }) => x.id === reply.body.data.id);
        assertEquals(saved, reply.body.data);
        continue;
      }
      // A IA confia no que a escrita devolve: tem de ser o mesmo que leria a seguir.
      // Filhos (linhas de orçamento, inspeções de um item) leem-se no detalhe do pai.
      const child = r.path.startsWith("/budgets") && r.path.includes("/lines")
        ? { parentId: a.ids.budgetId, list: "lines" }
        : r.path.includes("/inspections")
        ? { parentId: a.ids.itemId, list: "inspections" }
        : null;
      const id = child ? child.parentId : reply.body.data.id;
      const [, resource] = r.path.split("/");
      const { data } = (await call("GET", condo(a.cid, `/${resource}/${id}`), bearer(write.key)))
        .body;
      const read = child
        ? data[child.list].find((l: { id: string }) => l.id === reply.body.data.id)
        : data;
      for (const [key, value] of Object.entries(reply.body.data)) {
        assertEquals(value, read[key], `${r.method} ${r.path}: ${key}`);
      }
    }
    const author = await sqlExec(
      `SELECT updated_by->>'api_key_id' || ' ' || (updated_by->>'user_id')
      FROM core.ticket WHERE id = '${a.ids.ticketId}'`,
    );
    assertEquals(author, `${write.id} ${a.userId}`);
  });

  it("o que a key cria só a administração vê (o item de inspeção, só se o pedir inativo)", async () => {
    const r = await call("POST", condo(a.cid, "/tickets"), bearer(write.key), {
      title: "Porta da garagem",
      category: "parking",
    });
    assertEquals(r.body.data.visibility, "admin_only");
    const p = await call("POST", condo(a.cid, "/pathologies"), bearer(write.key), {
      title: "Bolor",
      category: "mould",
      affectsCommonArea: true,
    });
    assertEquals(p.body.data.status, "draft");
    const portal = () => call("GET", condo(a.cid, "/inspection-items/portal"), a.session);
    const hidden = { name: "Pára-raios pedido inativo", validityMonths: 12, isActive: false };
    const off = await call("POST", condo(a.cid, "/inspection-items"), bearer(write.key), hidden);
    assertEquals([off.status, off.body.data.isActive], [201, false]);
    assert(!(await portal()).text.includes(hidden.name));
    // Sem isActive nasce ativo e aparece logo aos condóminos, como na aplicação.
    const shown = { name: "Ventilação da garagem", validityMonths: 12 };
    const on = await call("POST", condo(a.cid, "/inspection-items"), bearer(write.key), shown);
    assertEquals([on.body.data.isActive, on.body.data.status], [true, "missing"]);
    assertStringIncludes((await portal()).text, shown.name);
  });

  it("item de inspeção: a key de escrita ativa e desativa, e fica registado quem e quando", async () => {
    const path = condo(a.cid, `/inspection-items/${a.ids.itemId}`);
    const read403 = await call("PATCH", path, bearer(read.key), { isActive: false });
    assertEquals([read403.status, read403.body.error.code], [403, "READ_ONLY_KEY"]);

    const off = await call("PATCH", path, bearer(write.key), { isActive: false });
    assertEquals([off.status, off.body.data.isActive, off.body.data.status], [
      200,
      false,
      "inactive",
    ]);
    const on = await call("PATCH", path, bearer(write.key), { isActive: true });
    assertEquals([on.status, on.body.data.isActive], [200, true]);
    assert(on.body.data.status !== "inactive");

    const log = await sqlExec(
      `SELECT string_agg((diff->'after'->>'is_active') || ' ' || (actor->>'api_key_id') || ' ' ||
              (actor->>'user_id') || ' ' || (created_at IS NOT NULL), ',' ORDER BY id)
         FROM audit.cdc_log
        WHERE table_name = 'inspection_item' AND row_id = '${a.ids.itemId}'
          AND diff->'after' ? 'is_active'`,
    );
    assertEquals(
      log.split(",").slice(-2),
      [`false ${write.id} ${a.userId} true`, `true ${write.id} ${a.userId} true`],
    );
  });

  it("a foto de uma fatura vira uma despesa por pagar, com a foto reduzida em anexo", async () => {
    await resetCalls(write.id);
    const key = bearer(write.key);
    const charge = await call("POST", condo(a.cid, "/charges"), key, {
      ...EXPENSE,
      supplierId: a.ids.supplierId,
      accountId: a.ids.accountId,
    });
    assertEquals(charge.status, 201, charge.text);
    const { id, kind, status, scope, originalAmount, openAmount } = charge.body.data;
    assertEquals(
      { kind, status, scope, originalAmount, openAmount },
      {
        kind: "payable",
        status: "open",
        scope: "condominium",
        originalAmount: 12345,
        openAmount: 12345,
      },
    );

    const photo = noisePng(3000, 2000);
    const path = condo(a.cid, `/charges/${id}/attachments`);
    const sent = await call("POST", path, key, fileForm(photo));
    assertEquals(sent.status, 201, sent.text);
    assertEquals(sent.body.data.mimeType, "image/jpeg");
    assert(sent.body.data.fileSize < photo.length, "a foto não foi reduzida");

    // Quem administra abre a foto no painel, e a key também: é a mesma descarga.
    const url = `${BASE_URL}${path}/${sent.body.data.id}`;
    const saved = await fetch(url, { headers: a.session });
    const bytes = new Uint8Array(await saved.arrayBuffer());
    assertEquals([saved.headers.get("content-type"), bytes[0], bytes[1]], [
      "image/jpeg",
      0xFF,
      0xD8,
    ]);
    assertStringIncludes(saved.headers.get("content-disposition")!, "Fatura_Zulmira_Quaresma.jpg");
    const viaKey = await fetch(url, { headers: key, redirect: "manual" });
    assertEquals(viaKey.status, 200);
    assertEquals(new Uint8Array(await viaKey.arrayBuffer()), bytes);
  });

  it("um fornecedor novo: o NIF fica gravado e não volta a sair; um NIF repetido devolve o que existe", async () => {
    await resetCalls(write.id);
    const key = bearer(write.key);
    const path = condo(a.cid, "/suppliers");
    const created = await call("POST", path, key, {
      name: "Jardins do Vale",
      legalName: "Jardins do Vale, Lda",
      nif: "511 000 031",
      accountId: a.ids.accountId,
      notes: "Da fatura 2026/0057",
    });
    assertEquals(created.status, 201, created.text);
    const { id, name, legalName, nif } = created.body.data;
    assertEquals([name, nif], ["Jardins do Vale", "5***31"]);
    assert(legalName.includes("***") && !legalName.includes("Jardins"), legalName);
    const saved = await sqlExec(
      `SELECT nif || ' ' || (created_by->>'api_key_id') FROM core.supplier WHERE id = '${id}'`,
    );
    assertEquals(saved, `511 000 031 ${write.id}`);

    // A key vê o NIF mascarado: sem isto criava o mesmo fornecedor com outro nome.
    const count = () =>
      sqlExec(`SELECT count(*) FROM core.supplier WHERE condominium_id = '${a.cid}'`);
    const before = await count();
    for (const [repeated, existing] of [["511000031", id], ["298 765 432", a.ids.supplierId]]) {
      const r = await call("POST", path, key, { name: "Outro nome", nif: repeated });
      assertEquals([r.status, r.body.error.code], [409, "SUPPLIER_EXISTS"], r.text);
      assertStringIncludes(r.body.error.message, existing);
      assert(!r.text.includes("298") && !r.text.includes("511"), r.text);
    }
    for (
      const field of ["contactName", "contactEmail", "contactPhone", "matchKeywords", "isActive"]
    ) {
      const r = await call("POST", path, key, { name: "x", [field]: "a@exemplo.pt" });
      assertEquals([r.status, r.body.error.code], [400, "FIELD_NOT_ALLOWED"], field);
    }
    assertEquals(await count(), before);

    // Só conta o condomínio da key; e quem administra pode repetir um NIF de propósito.
    const inB = await call("POST", condo(b.cid, "/suppliers"), b.session, {
      name: "Só no B",
      nif: "512000036",
    });
    const own = await call("POST", path, key, { name: "Energia Exemplo", nif: "512 000 036" });
    assertEquals(own.status, 201, own.text);
    assert(!own.text.includes(inB.body.data.id));
    const byPerson = await call("POST", path, a.session, { name: "Jardins II", nif: "511000031" });
    assertEquals(byPerson.status, 201, byPerson.text);
  });

  it("uma key não cobra a uma fração nem envia outro tipo de ficheiro", async () => {
    await resetCalls(write.id);
    const key = bearer(write.key);
    const count = () =>
      sqlExec(
        `SELECT (SELECT count(*) FROM finance.charge WHERE condominium_id = '${a.cid}') || ' ' ||
        (SELECT count(*) FROM core.attachment WHERE condominium_id = '${a.cid}')`,
      );
    const before = await count();
    const file = condo(a.cid, `/charges/${a.ids.chargeId}/attachments`);
    const extra = fileForm();
    extra.set("nome", "x");
    const text = new TextEncoder().encode("<script>");
    const cases: [string, unknown, number, string][] = [
      [condo(a.cid, "/charges"), { ...EXPENSE, kind: "receivable" }, 400, "FIELD_NOT_ALLOWED"],
      [condo(a.cid, "/charges"), { ...EXPENSE, unitId: a.ids.unitId }, 400, "FIELD_NOT_ALLOWED"],
      [condo(a.cid, "/charges"), { ...EXPENSE, nature: "credit" }, 400, "FIELD_NOT_ALLOWED"],
      [file, { file: "fatura.jpg" }, 415, "FILE_REQUIRED"],
      [file, extra, 400, "FIELD_NOT_ALLOWED"],
      [file, fileForm(text, "a.html", "text/html"), 415, "MIME_NOT_ALLOWED"],
      [file, fileForm(text, "a.png"), 400, "MIME_CONTENT_MISMATCH"],
      [file, fileForm(new Uint8Array(21 * 1024 * 1024), "a.png"), 413, "FILE_TOO_LARGE"],
    ];
    for (const [path, body, status, code] of cases) {
      const r = await call("POST", path, key, body);
      assertEquals([r.status, r.body?.error?.code], [status, code], r.text);
    }
    assertEquals(await count(), before);
  });

  it("campos, parâmetros e textos que a key não pode enviar são recusados sem efeito", async () => {
    await resetCalls(write.id);
    const path = condo(a.cid, `/tickets/${a.ids.ticketId}`);
    const before = await sqlExec(
      `SELECT row_to_json(t)::text FROM core.ticket t WHERE id = '${a.ids.ticketId}'`,
    );
    const cases: [string, string, unknown, number, string][] = [
      ["PATCH", path, { status: "closed" }, 400, "FIELD_NOT_ALLOWED"],
      ["PATCH", path, { title: "x", visibility: "public" }, 400, "FIELD_NOT_ALLOWED"],
      ["PATCH", path, { unitId: a.ids.unitId }, 400, "FIELD_NOT_ALLOWED"],
      ["PATCH", path, { description: "Ligar a *** para ***" }, 400, "MASKED_VALUE"],
      ["PATCH", path, [{ title: "x" }], 400, "INVALID_JSON"],
      ["PATCH", `${path}?force=1`, { title: "x" }, 400, "PARAM_NOT_ALLOWED"],
      ["GET", condo(a.cid, "/charges?sourceId=x"), undefined, 400, "PARAM_NOT_ALLOWED"],
    ];
    for (const [method, url, body, status, code] of cases) {
      const r = await call(method, url, bearer(write.key), body);
      assertEquals([r.status, r.body.error.code], [status, code], url);
    }
    const form = new FormData();
    form.set("title", "x");
    const multipart = await fetch(`${BASE_URL}${path}`, {
      method: "PATCH",
      headers: bearer(write.key),
      body: form,
    });
    await multipart.body?.cancel();
    assertEquals(multipart.status, 415);
    assertEquals(
      await sqlExec(
        `SELECT row_to_json(t)::text FROM core.ticket t WHERE id = '${a.ids.ticketId}'`,
      ),
      before,
    );
  });

  it("um erro de dados não devolve SQL nem o valor enviado", async () => {
    await resetCalls(read.id);
    const secret = "VALOR_SECRETO";
    for (const headers of [bearer(read.key), a.session]) {
      const r = await call("GET", condo(a.cid, `/charges?competence_from=${secret}`), headers);
      assertEquals(r.status, 400, r.text);
      assert(!r.text.includes(secret) && !/select|params/i.test(r.text), r.text);
    }
    const log = await docker("logs", "--since", "30s", "mague-api");
    assert(!log.includes(secret), "o valor ficou no log");
  });

  it("uma key não cria, lista nem revoga keys", async () => {
    for (
      const [method, path, body] of [
        ["GET", "/api_keys", undefined],
        ["POST", "/api_keys", { name: "x", access: "write", password: PASS }],
        ["POST", `/api_keys/${read.id}/revoke`, {}],
      ] as const
    ) {
      const r = await call(method, condo(a.cid, path), bearer(write.key), body);
      assertEquals(r.status, 403, path);
    }
    assertEquals((await call("GET", condo(a.cid, "/units"), bearer(read.key))).status, 200);
  });

  it("criar exige a senha certa, e há um máximo de 3 ativas", async () => {
    const path = condo(a.cid, "/api_keys");
    const none = await call("POST", path, a.session, { name: "x" });
    assertEquals(none.status, 400);
    const wrong = await call("POST", path, a.session, { name: "x", password: "errada" });
    assertEquals([wrong.status, wrong.body.error.code], [403, "INVALID_PASSWORD"]);

    // Cinco pedidos ao mesmo tempo: só cabe mais uma (já há duas).
    const many = await Promise.all(
      Array.from(
        { length: 5 },
        (_, i) => call("POST", path, a.session, { name: `paralela ${i}`, password: PASS }),
      ),
    );
    assertEquals(many.filter((r) => r.status === 201).length, 1);
    assertEquals(many.filter((r) => r.status === 409).length, 4);
    const third = many.find((r) => r.status === 201)!.body.data;
    assertEquals(third.access, "read", "sem escolha, a key é só de leitura");
    await call("POST", `${path}/${third.id}/revoke`, a.session, {});
  });

  it("adivinhar a senha ao criar uma key gasta as tentativas do login", async () => {
    const env = {
      API_KEYS_ENABLED: "true",
      LOGIN_RATE_LIMIT_MAX_PER_IDENTIFIER_IP: "3",
      LOGIN_RATE_LIMIT_WINDOW_SECONDS: "30",
    };
    await withApi(3973, env, async (url) => {
      // IP próprio: o contador não se mistura com o dos outros testes.
      const session = { ...a.session, "x-forwarded-for": "203.0.113.77" };
      const guess = (password: string) =>
        call("POST", condo(a.cid, "/api_keys"), session, { name: "x", password }, url);
      // Em paralelo, que é como se tentava passar à frente do contador.
      const burst = await Promise.all(Array.from({ length: 10 }, (_, i) => guess(`errada ${i}`)));
      assertEquals(burst.filter((r) => r.status === 403).length, 3);
      assertEquals(burst.filter((r) => r.status === 429).length, 7);
      // Com a senha certa também: senão a resposta dizia quando se acertou.
      assertEquals((await guess(PASS)).status, 429);
    });
  });

  it("um Super que não administra o condomínio, e outro administrador, não chegam às keys", async () => {
    const superHeaders = await loginAsSuper();
    const body = { name: "x", password: "test" };
    assertEquals((await call("POST", condo(a.cid, "/api_keys"), superHeaders, body)).status, 403);
    assertEquals((await call("GET", condo(a.cid, "/api_keys"), superHeaders)).status, 403);

    // Segundo administrador do mesmo condomínio: vê e revoga só as suas.
    await sqlExec(`INSERT INTO core.manager (condominium_id, user_id, is_active)
      VALUES ('${a.cid}', '${b.userId}', true)`);
    const list = await call("GET", condo(a.cid, "/api_keys"), b.session);
    assertEquals(list.body.data.keys, []);
    const revoke = await call(
      "POST",
      condo(a.cid, `/api_keys/${read.id}/revoke`),
      b.session,
      {},
    );
    assertEquals(revoke.status, 404);
    await sqlExec(`DELETE FROM core.manager
      WHERE condominium_id = '${a.cid}' AND user_id = '${b.userId}'`);
  });

  it("60 chamadas por minuto; a seguinte é recusada", async () => {
    // Longe da mudança de minuto, para a contagem ficar toda na mesma janela.
    const second = new Date().getSeconds();
    if (second > 45) await new Promise((r) => setTimeout(r, (61 - second) * 1000));
    await resetCalls(read.id);
    const statuses = await Promise.all(
      Array.from({ length: 65 }, async () => {
        const r = await call("GET", condo(a.cid, "/dashboard/metrics"), bearer(read.key));
        if (r.status === 429) assert(Number(r.headers.get("retry-after")) > 0);
        return r.status;
      }),
    );
    assertEquals(statuses.filter((s) => s === 200).length, 60);
    assertEquals(statuses.filter((s) => s === 429).length, 5);
    await resetCalls(read.id);
  });

  it("cada chamada fica registada com o id da key, sem a key nem ids do endereço", async () => {
    await call("GET", condo(a.cid, `/units/${a.ids.unitId}`), bearer(read.key));
    const log = await docker("logs", "--since", "2m", "mague-api");
    const line = log.split("\n").find((l) =>
      l.includes(`key=${read.id} GET /v1/admin/condominiums/:cid/units/:unitId 200`)
    );
    assert(line, "chamada sem registo");
    assert(!log.includes(read.key) && !log.includes(write.key), "a key ficou no log");
  });

  it("o hash da senha e o da key não entram no log de auditoria", async () => {
    const rows = await sqlExec(`SELECT count(*), count(*) FILTER (
        WHERE snapshot::text ~ '(password|key)_hash' OR diff::text ~ '(password|key)_hash')
      FROM audit.cdc_log
      WHERE (table_name = 'api_key' AND row_id IN ('${read.id}', '${write.id}'))
         OR (table_name = 'user' AND row_id = '${a.userId}')`);
    const [total, withHash] = rows.split("|").map(Number);
    assert(total >= 3);
    assertEquals(withHash, 0);
  });

  it("com o interruptor desligado nada funciona; sem contador de chamadas, recusa", async () => {
    await Promise.all([
      withApi(3971, { API_KEYS_ENABLED: "false" }, async (url) => {
        const r = await call("GET", condo(a.cid, "/units"), bearer(read.key), undefined, url);
        assertEquals([r.status, r.body.error.code], [401, "INVALID_API_KEY"]);
        assertEquals((await call("GET", "/ai.md", {}, undefined, url)).status, 404);
        const create = await call(
          "POST",
          condo(a.cid, "/api_keys"),
          a.session,
          { name: "x", password: PASS },
          url,
        );
        assertEquals(create.status, 403);
      }),
      withApi(
        3972,
        { API_KEYS_ENABLED: "true", VALKEY_URL: "redis://localhost:1" },
        async (url) => {
          const r = await call("GET", condo(a.cid, "/units"), bearer(read.key), undefined, url);
          assertEquals(r.status, 503, r.text);
          assertEquals(r.body.data, undefined);
        },
      ),
    ]);
  });

  it("a documentação é pública e não traz dados de ninguém", async () => {
    const r = await call("GET", "/ai.md", {});
    assertEquals(r.status, 200);
    assertStringIncludes(r.headers.get("content-type")!, "text/markdown");
    assert(!r.text.includes(a.cid));
  });

  it("key errada, expirada, revogada, senha mudada ou sem administrar: sempre a mesma resposta", async () => {
    const units = condo(a.cid, "/units");
    const attempt = async (key: string) => {
      const r = await call("GET", units, bearer(key));
      return `${r.status} ${r.text}`;
    };
    const expected = await attempt("mague_key_" + "0".repeat(64));
    assertStringIncludes(expected, "401");

    assertEquals(await attempt("mague_key_"), expected);
    const set = (sql: string) => sqlExec(sql);
    const steps: [string, string, string][] = [
      [
        "expirada",
        `UPDATE core.api_key SET expires_at = now() - interval '1 second' WHERE id = '${read.id}'`,
        `UPDATE core.api_key SET expires_at = now() + interval '1 day' WHERE id = '${read.id}'`,
      ],
      [
        "administrador inativo",
        `UPDATE core.manager SET is_active = false WHERE user_id = '${a.userId}'`,
        `UPDATE core.manager SET is_active = true WHERE user_id = '${a.userId}'`,
      ],
      [
        "administrador removido",
        `UPDATE core.manager SET deleted_at = now() WHERE user_id = '${a.userId}'`,
        `UPDATE core.manager SET deleted_at = NULL WHERE user_id = '${a.userId}'`,
      ],
      [
        "conta inativa",
        `UPDATE core."user" SET is_active = false WHERE id = '${a.userId}'`,
        `UPDATE core."user" SET is_active = true WHERE id = '${a.userId}'`,
      ],
      [
        "conta removida",
        `UPDATE core."user" SET deleted_at = now() WHERE id = '${a.userId}'`,
        `UPDATE core."user" SET deleted_at = NULL WHERE id = '${a.userId}'`,
      ],
      [
        "condomínio apagado",
        `UPDATE core.condominium SET deleted_at = now() WHERE id = '${a.cid}'`,
        `UPDATE core.condominium SET deleted_at = NULL WHERE id = '${a.cid}'`,
      ],
    ];
    for (const [name, breakIt, restore] of steps) {
      await set(breakIt);
      assertEquals(await attempt(read.key), expected, name);
      await set(restore);
      assertStringIncludes(await attempt(read.key), "200", `${name}: controlo`);
    }

    const revoked = await call(
      "POST",
      condo(a.cid, `/api_keys/${read.id}/revoke`),
      a.session,
      {},
    );
    assertEquals(revoked.body.data.status, "revoked");
    assertEquals(await attempt(read.key), expected, "revogada");

    // Mudar a senha desliga as que existem, e uma nova já funciona.
    const changed = await call("POST", "/v1/auth/change-password", a.session, {
      currentPassword: PASS,
      newPassword: `${PASS}-nova`,
    });
    assertEquals(changed.status, 204);
    assertEquals(await attempt(write.key), expected, "senha mudada");
    const list = await call("GET", condo(a.cid, "/api_keys"), a.session);
    assertEquals(
      list.body.data.keys.find((k: { id: string }) => k.id === write.id).status,
      "password_changed",
    );
    const fresh = await call("POST", condo(a.cid, "/api_keys"), a.session, {
      name: "depois",
      password: `${PASS}-nova`,
    });
    assertStringIncludes(await attempt(fresh.body.data.key), "200");
  });

  it("limpeza", async () => {
    const superHeaders = await loginAsSuper();
    for (const t of [a, b]) {
      await sqlExec(`DELETE FROM core.api_key WHERE user_id = '${t.userId}'`);
      await sqlExec(`DELETE FROM core.manager WHERE user_id = '${t.userId}'`);
      await deleteTestUser(t.userId);
      await call("DELETE", `/v1/super/condominiums/${t.cid}`, superHeaders);
    }
  });
});
