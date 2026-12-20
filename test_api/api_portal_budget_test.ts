// Portal: um orçamento por aprovar é trabalho interno da administração. O painel já o
// escondia; a API tem de o recusar a quem a chame diretamente. Ver ADR 0003.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { Client } from "$shared/client/mod.ts";
import { loginAs, loginAsSuper } from "./_helpers/auth.ts";
import { deleteTestUser, seedTestUser, sqlExec } from "./_helpers/db.ts";
import { seedScenario } from "./_helpers/fixtures.ts";

const BASE_URL = "http://localhost:3000";
const PASS = "portal-pass-123";

describe("portal - orçamentos", () => {
  it("o condómino só vê os aprovados: lista, detalhe e mapa de quotas", async () => {
    const admin = new Client({ baseUrl: BASE_URL });
    const email = `orcamento-${crypto.randomUUID().slice(0, 8)}@exemplo.pt`;
    const fx = await seedScenario(admin, await loginAsSuper())
      .withCondo("Portal Orçamentos")
      .withUnit({ designation: "A" })
      .withOccupant({ name: "Proprietário A", email, unitDesignation: "A" })
      .build();
    const userId = await seedTestUser({ email, password: PASS });
    try {
      await sqlExec(
        `UPDATE core.occupant SET user_id = '${userId}' WHERE id = '${fx.occupants[0].id}'`,
      );
      const create = async (year: string, status: string) => {
        const { data } = await admin.admin.createBudget(
          { year },
          { headers: fx.hdr() },
        );
        await sqlExec(`UPDATE core.budget SET status = '${status}' WHERE id = '${data.id}'`);
        return data.id;
      };
      const approved = await create("2025", "approved");
      const hidden = [await create("2026", "draft"), await create("2027", "not_approved")];

      const headers = await loginAs(email, PASS);
      const get = async (path: string) => {
        const res = await fetch(
          `${BASE_URL}/v1/portal/condominiums/${fx.condominium.id}/budgets${path}`,
          { headers },
        );
        return { status: res.status, body: await res.json() };
      };

      const list = await get("?status=draft");
      assertEquals(list.body.data.map((b: { id: string }) => b.id), [approved]);
      assertEquals((await get(`/${approved}`)).status, 200);
      assertEquals((await get(`/${approved}/quota_map`)).status, 200);
      for (const id of hidden) {
        assertEquals((await get(`/${id}`)).status, 404);
        assertEquals((await get(`/${id}/quota_map`)).status, 404);
      }
    } finally {
      await sqlExec(
        `UPDATE core.occupant SET user_id = NULL WHERE id = '${fx.occupants[0].id}'`,
      );
      await fx.cleanup();
      await deleteTestUser(userId);
    }
  });
});
