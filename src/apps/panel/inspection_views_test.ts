// Render das páginas de inspeções com dados mock. Sem BD/API.

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { render } from "./render.ts";
import { testAdminNav } from "./_admin_nav_fixture.ts";
import {
  daysLeftLabel,
  itemBody,
  sortByUrgency,
  validityLabel,
  viewHelpers,
} from "./controllers/admin_inspection.ts";
import type { Inspection, InspectionItem } from "$shared/client/mod.ts";

const base = { currentCondominiumId: "c1", adminNav: testAdminNav, ...viewHelpers };

const inspection = (id: string, doneDate: string, over: Partial<Inspection> = {}): Inspection => ({
  id,
  inspectionItemId: "it1",
  doneDate,
  validityMonths: 12,
  validUntil: `${Number(doneDate.slice(0, 4)) + 1}${doneDate.slice(4)}`,
  supplierId: "s1",
  supplier: { id: "s1", name: "Extintores Lda", nif: null },
  notes: null,
  attachments: [],
  createdAt: `${doneDate}T10:00:00Z`,
  updatedAt: `${doneDate}T10:00:00Z`,
  ...over,
});

const item = (over: Partial<InspectionItem> = {}): InspectionItem => ({
  id: "it1",
  code: "I004",
  condominiumId: "c1",
  name: "Extintores",
  validityMonths: 24,
  notifyDaysBefore: 30,
  notes: null,
  isActive: true,
  status: "missing",
  daysLeft: null,
  current: null,
  inspections: [],
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  ...over,
});

const summary = { ok: 0, due_soon: 0, expired: 0, missing: 1, inactive: 0 };

Deno.test("lista: item sem inspeção conta como alerta e mostra o estado", async () => {
  const html = await render("pages/inspection/list.vto", {
    ...base,
    items: [item()],
    summary,
  });
  assertStringIncludes(html, "Sem inspeção");
  assertStringIncludes(html, 'href="/admin/c/c1/inspections/it1"');
  // O modal "Novo item" cria só o item, sem inspeção.
  const modal = html.slice(html.indexOf('id="modal_inspection_item"'));
  assertStringIncludes(modal, 'action="/admin/c/c1/inspections"');
  assert(!modal.includes('name="doneDate"'));
});

Deno.test("item sem inspeção: pede o primeiro registo e não mostra histórico", async () => {
  const html = await render("pages/inspection/show.vto", {
    ...base,
    item: item(),
    suppliers: [],
    today: "2026-12-21",
  });
  assertStringIncludes(html, "Sem inspeção registada");
  assert(!html.includes("Histórico"));
});

Deno.test("registar inspeção: validade vem do item, empresa da última, data não pode ser futura", async () => {
  const last = inspection("2", "2026-03-01");
  const html = await render("pages/inspection/show.vto", {
    ...base,
    item: item({ status: "ok", daysLeft: 70, current: last, inspections: [last] }),
    suppliers: [{ id: "s1", name: "Extintores Lda" }],
    today: "2026-12-21",
  });
  const modal = html.slice(html.indexOf('id="modal_inspection"'));
  assertStringIncludes(modal, 'max="2026-12-21"');
  assertStringIncludes(modal, 'enctype="multipart/form-data"');
  assertStringIncludes(modal, "validityMonths: 24");
  assertStringIncludes(modal, 'supplierId: "s1"');
});

Deno.test("histórico: todas as inspeções, a atual marcada, anexos no caminho da inspeção", async () => {
  const current = inspection("2", "2026-03-01", {
    attachments: [{
      id: "a1",
      inspectionId: "2",
      filename: "relatorio.pdf",
      mimeType: "application/pdf",
      fileSize: 1000,
      createdAt: "2026-03-01T10:00:00Z",
    }],
  });
  const older = inspection("1", "2025-03-01");
  const html = await render("pages/inspection/show.vto", {
    ...base,
    item: item({ status: "ok", daysLeft: 70, current, inspections: [current, older] }),
    suppliers: [],
    today: "2026-12-21",
  });
  const history = html.slice(html.indexOf("Histórico"));
  assertEquals((history.match(/>atual</g) ?? []).length, 1);
  assertStringIncludes(history, "01/03/2025");
  assertStringIncludes(html, 'href="/admin/c/c1/inspections/it1/inspections/2/attachments/a1"');
  assertStringIncludes(html, 'action="/admin/c/c1/inspections/it1/inspections/1/delete"');
});

Deno.test("ordem da lista: vencida, sem inspeção, a renovar, em ordem, desativado", () => {
  const at = (id: string, status: InspectionItem["status"]) => item({ id, name: id, status });
  const sorted = sortByUrgency([
    at("ok", "ok"),
    at("off", "inactive"),
    at("soon", "due_soon"),
    at("none", "missing"),
    at("late", "expired"),
  ]);
  assertEquals(sorted.map((i) => i.id), ["late", "none", "soon", "ok", "off"]);
});

Deno.test("rótulos: validade em anos quando é múltiplo de 12, dias que faltam", () => {
  assertEquals([6, 12, 24, 18, 1].map(validityLabel), [
    "6 meses",
    "1 ano",
    "2 anos",
    "18 meses",
    "1 mês",
  ]);
  assertEquals([5, 1, 0, -1, -3, null].map(daysLeftLabel), [
    "faltam 5 dias",
    "falta 1 dia",
    "vence hoje",
    "venceu há 1 dia",
    "venceu há 3 dias",
    null,
  ]);
});

Deno.test("lista: o código é do item e mostra-se ao lado do nome", async () => {
  const html = await render("pages/inspection/list.vto", { ...base, items: [item()], summary });
  const row = html.slice(html.indexOf("<tbody>"));
  assert(row.indexOf("I004") < row.indexOf("Extintores"));
});

const toggle = (html: string) => {
  const modal = html.slice(html.indexOf('id="modal_inspection_item"'));
  return modal.match(/<input type="checkbox" name="isActive"[^>]*>/)?.[0] ?? "";
};

Deno.test("novo item: a opção Ativo vem ligada, o item nasce ativo", async () => {
  const html = await render("pages/inspection/list.vto", { ...base, items: [], summary });
  assertStringIncludes(toggle(html), "checked");
});

Deno.test("editar item: a opção Ativo mostra o estado atual e grava-se pelo mesmo form", async () => {
  const show = (isActive: boolean) =>
    render("pages/inspection/show.vto", {
      ...base,
      item: item({ isActive, status: isActive ? "missing" : "inactive" }),
      suppliers: [],
      today: "2026-12-21",
    });
  assertStringIncludes(toggle(await show(true)), "checked");
  assert(!toggle(await show(false)).includes("checked"));
  assertStringIncludes(await show(true), 'action="/admin/c/c1/inspections/it1"');
});

Deno.test("form do item: desligar Ativo envia isActive false, ligado envia true", () => {
  const form = { name: "Ventiladores", validityMonths: "12" };
  assertEquals(itemBody(form).isActive, false);
  assertEquals(itemBody({ ...form, isActive: "on" }).isActive, true);
});
