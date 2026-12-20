import { render } from "$panel/render.ts";
import { client } from "$panel/client.ts";
import { parseFormString } from "$panel/libs/form_parsing.ts";

const STATUS_BADGES = {
  active: { label: "Ativa", tone: "success" },
  expired: { label: "Expirada", tone: "muted" },
  revoked: { label: "Revogada", tone: "muted" },
  password_changed: { label: "Desligada: senha alterada", tone: "muted" },
};

/** `createdKey` só existe no pedido que a criou: um refresh já não a mostra. */
export async function listApiKeys(createdKey: string | null = null) {
  const { data } = await client.admin.listApiKeys();
  return await render("pages/api_keys/list.vto", {
    title: "Keys para IA",
    section: "api-keys",
    enabled: data.enabled,
    keys: data.keys.map((k) => ({ ...k, badge: STATUS_BADGES[k.status] })),
    createdText: createdKey &&
      `Guia: ${data.docsUrl}\nEndereço base: ${data.baseUrl}\nKey: ${createdKey}`,
  });
}

export async function createApiKey(form: Record<string, string | File>) {
  const { data } = await client.admin.createApiKey({
    name: parseFormString(form, "name"),
    access: parseFormString(form, "access", { default: "read" }),
    // Sem trim: os espaços fazem parte da senha.
    password: String(form.password ?? ""),
  });
  return await listApiKeys(data.key);
}

export async function revokeApiKey(keyId: string) {
  await client.admin.revokeApiKey(keyId);
}
