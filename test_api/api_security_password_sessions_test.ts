// Mudar a password tem de pôr fora quem a roubou, e adivinhá-la tem de custar tentativas,
// mesmo com muitos pedidos ao mesmo tempo. Ver ADR 0020.

import { assertEquals } from "@std/assert";
import { describe, it } from "@std/testing/bdd";
import { loginAsSuper } from "./_helpers/auth.ts";
import { deleteTestUser, seedInviteToken, seedTestUser, sqlExec } from "./_helpers/db.ts";

const BASE_URL = "http://localhost:3000";
const PASS = "pass-antiga-123";
const NEW_PASS = "pass-nova-12345";
const LIMIT = 3;

const post = async (path: string, body: unknown, token?: string, ip?: string, base = BASE_URL) => {
  const res = await fetch(`${base}/v1${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(ip && { "x-forwarded-for": ip }),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
};
const getStatus = async (path: string, token: string) => {
  const res = await fetch(`${BASE_URL}/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  await res.body?.cancel();
  return res.status;
};
const login = async (email: string, password = PASS) =>
  (await post("/auth/login", { identifier: email, password })).body.data.token as string;

const newEmail = () => `sessoes-${crypto.randomUUID().slice(0, 8)}@exemplo.pt`;
const randomIp = () => `2001:db8::${crypto.randomUUID().slice(0, 4)}`;

/** A conta gere um condomínio, para a sessão ser testada também atrás do `apiAuth`. */
async function withManager(run: (a: { id: string; email: string; path: string }) => Promise<void>) {
  const email = newEmail();
  const id = await seedTestUser({ email, password: PASS });
  const cid = `co_${crypto.randomUUID().slice(0, 8)}`;
  await sqlExec(`INSERT INTO core.condominium (id, name) VALUES ('${cid}', 'Teste de sessões')`);
  await sqlExec(`INSERT INTO core.manager (user_id, condominium_id) VALUES ('${id}', '${cid}')`);
  try {
    await run({ id, email, path: `/admin/condominiums/${cid}/units` });
  } finally {
    await sqlExec(`DELETE FROM core.manager WHERE user_id = '${id}'`);
    await sqlExec(`UPDATE core.condominium SET deleted_at = now() WHERE id = '${cid}'`);
    await deleteTestUser(id);
  }
}

/** Segunda API com um limite baixo: a da suite corre com o limite desligado. */
async function withLowLimitApi(run: (baseUrl: string) => Promise<void>) {
  const port = 3987;
  const child = new Deno.Command("deno", {
    args: ["run", "-A", "src/apps/api/main.ts"],
    env: {
      PORT: String(port),
      LOGIN_RATE_LIMIT_MAX_PER_IDENTIFIER_IP: String(LIMIT),
      LOGIN_RATE_LIMIT_MAX_PER_IP_GLOBAL: "5",
    },
    stdout: "null",
    stderr: "null",
  }).spawn();
  const baseUrl = `http://localhost:${port}`;
  try {
    for (let i = 0; i < 60; i++) {
      const up = await fetch(`${baseUrl}/health`)
        .then(async (r) => (await r.body?.cancel(), r.ok)).catch(() => false);
      if (up) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await run(baseUrl);
  } finally {
    child.kill("SIGKILL");
    await child.status;
  }
}

const count = (statuses: number[], wanted: number) => statuses.filter((s) => s === wanted).length;

describe("password: sessões e tentativas", () => {
  it("mudar a password termina as outras sessões e mantém a própria", async () => {
    await withManager(async ({ email, path }) => {
      const [mine, stolen] = [await login(email), await login(email)];
      assertEquals(await getStatus(path, stolen), 200);

      const changed = await post(
        "/auth/change-password",
        { currentPassword: PASS, newPassword: NEW_PASS },
        mine,
      );
      assertEquals(changed.status, 204);

      assertEquals(await getStatus(path, stolen), 401);
      assertEquals(await getStatus("/auth/me", stolen), 401);
      const again = await post(
        "/auth/change-password",
        { currentPassword: NEW_PASS, newPassword: PASS },
        stolen,
      );
      assertEquals(again.status, 401);

      assertEquals(await getStatus(path, mine), 200);
      assertEquals(await getStatus("/auth/me", mine), 200);
      assertEquals(await getStatus(path, await login(email, NEW_PASS)), 200);
    });
  });

  it("repor a password, pelo email ou pela administração, termina as sessões", async () => {
    await withManager(async ({ id, email, path }) => {
      const beforeEmail = await login(email);
      const token = crypto.randomUUID();
      await seedInviteToken({ token, userId: id, purpose: "reset" });
      const reset = await post("/auth/reset-password", { token, password: NEW_PASS });
      assertEquals(reset.status, 200);
      assertEquals(await getStatus(path, beforeEmail), 401);
      assertEquals(await getStatus(path, reset.body.data.token), 200);

      const cid = path.split("/")[3];
      const res = await fetch(
        `${BASE_URL}/v1/admin/condominiums/${cid}/users/${id}/reset-password`,
        {
          method: "POST",
          headers: { ...await loginAsSuper(), "Content-Type": "application/json" },
          body: "{}",
        },
      );
      await res.body?.cancel();
      assertEquals(res.status, 200);
      assertEquals(await getStatus(path, reset.body.data.token), 401);
    });
  });

  it("pedidos em paralelo não passam o limite, no login e na mudança de password", async () => {
    await withManager(async ({ email }) => {
      const session = await login(email);
      await withLowLimitApi(async (base) => {
        const burst = (path: string, body: unknown, token?: string) => {
          const ip = randomIp();
          return Promise.all(
            Array.from({ length: 12 }, () => post(path, body, token, ip, base)),
          ).then((all) => all.map((r) => r.status));
        };
        const onLogin = await burst("/auth/login", { identifier: email, password: "errada-123" });
        assertEquals(count(onLogin, 401), LIMIT);
        assertEquals(count(onLogin, 429), 12 - LIMIT);

        const onChange = await burst(
          "/auth/change-password",
          { currentPassword: "errada-123", newPassword: NEW_PASS },
          session,
        );
        assertEquals(count(onChange, 429), 12 - LIMIT);
        assertEquals(count(onChange, 200) + count(onChange, 204), 0);
      });
    });
  });

  it("entrar com a password certa não gasta tentativas", async () => {
    await withManager(async ({ email }) => {
      await withLowLimitApi(async (base) => {
        const ip = randomIp();
        // Mais vezes do que o limite por conta e do que o limite global por IP.
        for (let i = 0; i < 8; i++) {
          const ok = await post(
            "/auth/login",
            { identifier: email, password: PASS },
            undefined,
            ip,
            base,
          );
          assertEquals(ok.status, 200);
        }
      });
    });
  });
});
