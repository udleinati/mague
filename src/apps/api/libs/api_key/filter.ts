// Filtra a resposta que sai para uma API key: campos não descritos caem, dados
// pessoais saem como `***`. Puro (sem BD). Ver ADR 0042.

import type { Shape } from "./shapes.ts";

export const MASK = "***";

// Com limites: sem eles, um texto longo sem `@` ocupava o processo durante segundos.
const EMAIL = /[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g;

const ACCENTS: Record<string, string> = {
  a: "[aáàâãä]",
  c: "[cç]",
  e: "[eéèêë]",
  i: "[iíìîï]",
  o: "[oóòôõö]",
  u: "[uúùûü]",
};

/** Esconde, dentro de textos livres, emails e os dados pessoais conhecidos. */
export function textMasker(
  personalValues: readonly (string | null)[],
): (text: string) => string {
  const patterns = new Set(personalValues.flatMap((v) => valuePatterns(v?.trim() ?? "")));
  // Os maiores primeiro: "Ana Maria Silva" antes de "Ana Maria".
  const sorted = [...patterns].sort((a, b) => b.length - a.length);
  const known = sorted.length > 0 ? new RegExp(sorted.join("|"), "gi") : null;
  return (text) => {
    const noEmails = text.replace(EMAIL, MASK);
    return known ? noEmails.replace(known, MASK) : noEmails;
  };
}

function valuePatterns(value: string): string[] {
  if (value.length < 5) return [];
  // NIF e telefones aparecem com e sem indicativo e espaços: "+351 912 345 678", "912345678".
  if (/^(PT)?[\d\s.()+-]+$/i.test(value)) {
    const digits = value.replace(/\D/g, "").replace(/^(00)?351(?=\d{9}$)/, "");
    return digits.length < 5 ? [] : [[...digits].join("[\\s.-]?")];
  }
  const words = value.split(/\s+/);
  // Nas notas escreve-se muitas vezes só o primeiro e o último nome.
  const names = words.length > 2 ? [words, [words[0], words.at(-1)!]] : [words];
  return names.map((n) => n.map(wordPattern).join("\\s+"));
}

/** A palavra com ou sem acentos. */
const wordPattern = (word: string) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[aceiou]/g, (letter) => ACCENTS[letter]);

/** Só os campos de `shape`, com os marcados e os textos mascarados. */
export function applyShape(
  value: unknown,
  shape: Shape,
  maskText: (text: string) => string,
): unknown {
  if (Array.isArray(value)) return value.map((v) => applyShape(v, shape, maskText));
  if (value === null || typeof value !== "object") return null;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(shape)) {
    if (!Object.hasOwn(source, key)) continue;
    const v = source[key];
    if (v === null || v === undefined) out[key] = null;
    else if (field.masked) out[key] = MASK;
    else if (field.of) out[key] = applyShape(v, field.of, maskText);
    else out[key] = leaf(v, maskText);
  }
  return out;
}

// Um objeto onde a descrição prevê um valor simples não sai: ninguém o reviu.
function leaf(v: unknown, maskText: (text: string) => string): unknown {
  if (typeof v === "string") return maskText(v);
  if (Array.isArray(v)) return v.map((x) => leaf(x, maskText));
  return v !== null && typeof v === "object" ? null : v;
}
