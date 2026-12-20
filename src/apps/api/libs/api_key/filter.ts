// Filtra a resposta que sai para uma API key: campos não descritos caem, dados
// pessoais saem mascarados. Puro (sem BD). Ver ADR 0042.

import type { MaskKind, Shape } from "./shapes.ts";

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

const PARTICLES = new Set(["da", "das", "de", "do", "dos", "e"]);

// Três asteriscos sempre, para não revelar o comprimento. Até 3 letras, só a primeira.
const maskWord = (word: string) =>
  word.length <= 3 ? `${word[0]}${MASK}` : `${word[0]}${MASK}${word.at(-1)}`;

/** "Maria da Silva" passa a "M***a da S***a". */
function maskName(name: string): string {
  return name.replace(
    /[\p{L}\p{M}\p{N}]+/gu,
    (word) => PARTICLES.has(word.toLowerCase()) ? word : maskWord(word),
  );
}

// O domínio também se esconde: um domínio próprio identifica a pessoa.
function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return MASK;
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf(".");
  return `${maskWord(email.slice(0, at))}@${domain.slice(0, 1)}${MASK}${
    dot > 0 ? domain.slice(dot) : ""
  }`;
}

// O primeiro dígito só diz se é pessoa ou empresa, e o último é de controlo.
function maskNif(nif: string): string {
  const digits = nif.replace(/\D/g, "");
  return digits.length < 5 ? MASK : `${digits[0]}${MASK}${digits.slice(-2)}`;
}

const MASKERS: Record<MaskKind, (value: string) => string> = {
  name: maskName,
  email: maskEmail,
  nif: maskNif,
  phone: () => MASK,
};

/** Os dados pessoais do condomínio, para os encontrar nos textos livres. */
export interface PersonalValues {
  names: readonly (string | null)[];
  emails: readonly (string | null)[];
  phones: readonly (string | null)[];
  nifs: readonly (string | null)[];
}

/** Mascara, dentro de textos livres, emails e os dados pessoais conhecidos. */
export function textMasker(values: PersonalValues): (text: string) => string {
  const { names, emails, phones, nifs } = values;
  const patterns = new Set(
    [...names, ...emails, ...phones, ...nifs].flatMap((v) => valuePatterns(v?.trim() ?? "")),
  );
  // Os maiores primeiro: "Ana Maria Silva" antes de "Ana Maria".
  const sorted = [...patterns].sort((a, b) => b.length - a.length);
  const known = sorted.length > 0 ? new RegExp(sorted.join("|"), "gi") : null;
  const nifDigits = new Set(nifs.map((v) => numberDigits(v ?? "")));
  const maskKnown = (found: string) =>
    found.includes("@")
      ? maskEmail(found)
      : /\p{L}/u.test(found)
      ? maskName(found)
      : nifDigits.has(numberDigits(found))
      ? maskNif(found)
      : MASK;
  return (text) => {
    const noEmails = text.replace(EMAIL, (found) => maskEmail(found));
    return known ? noEmails.replace(known, maskKnown) : noEmails;
  };
}

// NIF e telefones aparecem com e sem indicativo e espaços: "+351 912 345 678", "912345678".
const numberDigits = (value: string) => value.replace(/\D/g, "").replace(/^(00)?351(?=\d{9}$)/, "");

function valuePatterns(value: string): string[] {
  if (value.length < 5) return [];
  if (/^(PT)?[\d\s.()+-]+$/i.test(value)) {
    const digits = numberDigits(value);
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
    else if (field.masked) out[key] = typeof v === "string" ? MASKERS[field.masked](v) : MASK;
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
