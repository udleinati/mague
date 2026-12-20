// O regresso do banco só liga a conta a quem pediu a ligação, no condomínio de onde partiu:
// sem isto, um link de autorização alheio ligaria outra conta (CSRF).

import { assertEquals } from "@std/assert";
import { signLinkState, verifyLinkState } from "./state.ts";

const INPUT = { condominiumId: "O8jHha", bankAccountId: "k4i0ELNpz7", userId: "u1" };

Deno.test("verifyLinkState - aceita o state do mesmo condomínio e utilizador", async () => {
  const state = await signLinkState(INPUT);
  assertEquals(await verifyLinkState(state, { condominiumId: "O8jHha", userId: "u1" }), {
    bankAccountId: "k4i0ELNpz7",
  });
});

Deno.test("verifyLinkState - recusa outro utilizador ou outro condomínio", async () => {
  const state = await signLinkState(INPUT);
  assertEquals(await verifyLinkState(state, { condominiumId: "O8jHha", userId: "u2" }), null);
  assertEquals(await verifyLinkState(state, { condominiumId: "XXXX", userId: "u1" }), null);
  const otherCid = "XXXX" + state.slice(state.indexOf("."));
  assertEquals(await verifyLinkState(otherCid, { condominiumId: "XXXX", userId: "u1" }), null);
});

Deno.test("verifyLinkState - recusa state adulterado", async () => {
  const state = await signLinkState(INPUT);
  assertEquals(
    await verifyLinkState(state.slice(0, -2) + "xx", { condominiumId: "O8jHha", userId: "u1" }),
    null,
  );
  assertEquals(await verifyLinkState("O8jHha", { condominiumId: "O8jHha", userId: "u1" }), null);
});
