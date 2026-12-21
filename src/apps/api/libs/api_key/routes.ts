// Rotas que uma API key pode chamar. Fora desta lista é tudo recusado, e a documentação
// para a IA sai daqui: abrir uma rota e documentá-la é a mesma alteração. Ver ADR 0042.

import { PATHOLOGY_CATEGORIES } from "$api/libs/postgres/schemas/pathology.ts";
import { TICKET_CATEGORIES } from "$api/libs/postgres/schemas/ticket.ts";
import { env } from "$config/env.ts";
import * as shapes from "./shapes.ts";
import type { Shape } from "./shapes.ts";

export const API_KEY_BASE_PATH = "/v1/admin/condominiums/:cid";

export interface Param {
  text: string;
  example: unknown;
  required?: true;
  /** Só aceita o valor do exemplo. */
  fixed?: true;
}
export type Params = Record<string, Param>;

export interface ApiKeyRoute {
  method: "GET" | "POST" | "PATCH";
  /** Relativo a `API_KEY_BASE_PATH`, igual ao do router. */
  path: string;
  title: string;
  when: string;
  limits?: string;
  query?: Params;
  body?: Params;
  /** Nome da entidade em `ENTITIES`. */
  returns: keyof typeof ENTITIES;
  list?: true;
  /** Recebe um ficheiro (`multipart/form-data`) em vez de JSON. */
  upload?: true;
  /** Devolve o ficheiro de um anexo desta entidade, não JSON; cada descarga fica registada. */
  download?: "document" | "assembly" | "charge";
  /** Campos que esta rota não devolve: vinham vazios e enganavam a IA. */
  omits?: string[];
}

export const ENTITIES = {
  "Fração": shapes.unit,
  "Cobrança ou despesa": shapes.charge,
  "Anexo": shapes.attachment,
  "Fornecedor": shapes.supplier,
  "Rubrica": shapes.account,
  "Orçamento": shapes.budget,
  "Linha de orçamento": shapes.budgetLine,
  "Lançamento recorrente": shapes.recurring,
  "Ocorrência": shapes.ticket,
  "Patologia": shapes.pathology,
  "Item de inspeção": shapes.inspectionItem,
  "Inspeção": shapes.inspection,
  "Indicadores": shapes.metrics,
  "Execução do orçamento": shapes.budgetExecution,
  "Execução por assembleia": shapes.assemblyExecution,
  "Contas do ano": shapes.annualAccounts,
  "Previsão de caixa": shapes.cashflow,
  "Movimentos do ano": shapes.cashMovements,
  "Conta bancária": shapes.bankAccount,
  "Saldos do banco": shapes.bankBalances,
  "Resumo do banco": shapes.bankSummary,
  "Movimento do banco": shapes.bankTransaction,
  "Conciliação": shapes.settlement,
  "Recibo": shapes.receipt,
  "Recibo por emitir": shapes.receiptPending,
  "Recibo dispensado": shapes.receiptSkipped,
  "Apólice": shapes.insurancePolicy,
  "Seguro da fração": shapes.insuranceUnitStatus,
  "Assembleia": shapes.assembly,
  "Presença": shapes.assemblyAttendee,
  "Ficheiro": shapes.assemblyFile,
  "Pasta de documentos": shapes.documentFolder,
  "Documento": shapes.document,
  "Frações em atraso": shapes.overdueUnits,
  "Transferência do fundo de reserva": shapes.fcrTransfer,
  "Plano de pagamento": shapes.paymentPlan,
  "Ocupante": shapes.occupant,
  "Ligação a uma fração": shapes.unitOccupant,
} satisfies Record<string, Shape>;

const p = (text: string, example: unknown): Param => ({ text, example });
const DOWNLOAD_LIMITS = `PDF, JPEG, PNG, WEBP ou HEIC, até ${env.upload.maxFileSizeMb} MB. ` +
  "Conta como uma chamada, seja qual for o tamanho. O conteúdo vem sem máscara, e cada " +
  "descarga fica registada em nome da pessoa dona da key.";
const req = (text: string, example: unknown): Param => ({ text, example, required: true });
const oneOf = (values: readonly string[]) => values.map((v) => `\`${v}\``).join(", ");
const optionalAll = (params: Params): Params =>
  Object.fromEntries(
    Object.entries(params).map(([k, { text, example }]) => [k, { text, example }]),
  );

const yearQuery: Params = { year: p("Ano, com 4 algarismos.", 2026) };
const ticketCategories = "`elevator` (elevador), `lighting` (iluminação), `plumbing` (água e " +
  "esgotos), `hvac` (ventilação e climatização), `common_area` (zona comum), `facade` (fachada), " +
  "`parking` (estacionamento), `garden` (jardim), `security` (segurança), `cleaning` (limpeza) " +
  "ou `other` (outra)";
const pathologyCategories = "`crack` (fissura), `infiltration` (infiltração), `humidity` " +
  "(humidade), `efflorescence` (salitre), `detachment` (descolamento), `corrosion` (corrosão), " +
  "`mould` (bolor), `structural` (estrutural) ou `other` (outra)";

const ticketTexts: Params = {
  title: req("Título, até 200 caracteres.", "Lâmpada fundida no 2º andar"),
  category: req(`Categoria: ${ticketCategories}.`, "lighting"),
  description: p("Descrição, até 5000 caracteres.", "A luz do patamar não acende."),
  priority: p("`low`, `normal`, `high` ou `urgent`. Por omissão, `normal`.", "normal"),
  location: p("Local no prédio, até 200 caracteres.", "Patamar do 2º andar"),
};
// Só na criação: mudar a fração depois mostrava a ocorrência a outros condóminos.
const ticketBody: Params = {
  ...ticketTexts,
  unitId: p("Fração a que diz respeito. Omite se for de todo o prédio.", "k3J9xQ2mZa"),
};
const pathologyBody: Params = {
  title: req("Título, até 255 caracteres.", "Fissura na fachada norte"),
  category: req(`Tipo: ${pathologyCategories}.`, "crack"),
  affectsCommonArea: p(
    "`true` se afeta as partes comuns. Tem de haver isto ou `unitIds`.",
    true,
  ),
  unitIds: p(
    "Lista de frações afetadas. Numa alteração substitui a lista inteira: envia todas.",
    ["k3J9xQ2mZa"],
  ),
  description: p("Descrição com o local, até 4000 caracteres.", "Cerca de 40 cm, junto à janela."),
  detectedAt: p("Data em que foi detetada. Por omissão, hoje.", "2026-02-10"),
  resolutionNotes: p("O que foi feito, até 4000 caracteres.", "Selada com mástique."),
};
const inspectionItemBody: Params = {
  name: req("O que se inspeciona, até 200 caracteres.", "Elevadores"),
  validityMonths: req(
    "Periodicidade em meses, de 1 a 120: a validade por omissão de cada inspeção.",
    24,
  ),
  notifyDaysBefore: p("Dias de antecedência do aviso, de 0 a 365. Por omissão, 30.", 60),
  notes: p("Notas, até 2000 caracteres.", "Elevador do Bloco 2."),
  isActive: p(
    "`true` (ativo) ou `false` (inativo). Por omissão, `true`. Ativo: os condóminos veem-no e " +
      "conta para os avisos.",
    true,
  ),
};
const inspectionBody: Params = {
  doneDate: req("Data em que foi feita. Não pode ser no futuro.", "2025-06-03"),
  validityMonths: p("Validade em meses, de 1 a 120. Por omissão, a periodicidade do item.", 24),
  supplierId: p("Empresa que a fez.", "s8Lw02KdPq"),
  notes: p("Observações da visita, até 2000 caracteres.", "Faltam 3 sinais de saída."),
};
const budgetBody: Params = {
  notes: p("Título ou notas.", "Orçamento ordinário 2027"),
  fcrPercentage: p(
    "Percentagem para o fundo comum de reserva, em texto. Por omissão, `10.00`.",
    "10.00",
  ),
  installments: p("Número de prestações, de 1 a 120. Só nos suplementares.", 6),
};

const expenseBody: Params = {
  kind: { ...req("Sempre `payable`: uma key só cria despesas.", "payable"), fixed: true },
  description: req(
    "O que é, sem nomes nem NIF de pessoas.",
    "Manutenção do elevador - março",
  ),
  amountCents: req("Total a pagar, com IVA, em cêntimos.", 15990),
  issueDate: req("Data da fatura.", "2026-03-01"),
  dueDate: p(
    "Data limite de pagamento. Sem ela, a despesa nunca aparece como vencida.",
    "2026-03-31",
  ),
  competencePeriod: p(
    "Mês a que diz respeito, sempre com o dia 1. Por omissão, o mês de `issueDate`.",
    "2026-03-01",
  ),
  supplierId: p("Fornecedor.", "s8Lw02KdPq"),
  accountId: p("Rubrica. Normalmente é a `accountId` do fornecedor.", "a7Tn51RvBc"),
  invoiceNumber: p("Número da fatura, até 100 caracteres.", "FT 2026/118"),
  note: p("Nota interna: os condóminos não a veem.", "Fatura em papel no arquivo."),
};

const supplierBody: Params = {
  name: req("Nome comercial, como se lê na fatura.", "Canalizações Exemplo"),
  legalName: p("Nome legal, como vem na fatura.", "Canalizações Exemplo, Unipessoal Lda"),
  nif: p("NIF do fornecedor, como vem na fatura.", "509000019"),
  accountId: p("Rubrica habitual das despesas deste fornecedor.", "a7Tn51RvBc"),
  notes: p("Notas internas.", "Criado a partir da fatura FR 2026/31."),
};

const draftOnly = "Só funciona em orçamentos em rascunho (`draft`).";

export const API_KEY_ROUTES: ApiKeyRoute[] = [
  {
    method: "GET",
    path: "/units",
    title: "Listar frações",
    when: "Para saber que frações existem, quem deve e quanto, e para obter o id de uma fração.",
    limits: "Devolve todas de uma vez, sem páginas.",
    returns: "Fração",
    list: true,
  },
  {
    method: "GET",
    path: "/units/:unitId",
    title: "Ver uma fração",
    when: "Quando já tens o id e só precisas dessa fração.",
    returns: "Fração",
  },
  {
    method: "GET",
    path: "/charges",
    title: "Listar cobranças e despesas",
    when: "Para procurar despesas do condomínio (`kind=payable`) ou cobranças às frações " +
      "(`kind=receivable`).",
    limits: "Sem `page` devolve até 500. Com `page`, a resposta traz `pagination` com `page`, " +
      "`perPage`, `total` e `totalPages`.",
    query: {
      kind: p("`payable` (despesas) ou `receivable` (cobranças).", "payable"),
      status: p(
        "Um estado, ou `open_any` para tudo o que está por pagar.",
        "open_any",
      ),
      year: p("Ano a que dizem respeito.", 2026),
      competence_from: p("Desde esta data, inclusive.", "2026-01-01"),
      competence_to: p("Até esta data, inclusive.", "2026-03-31"),
      unitId: p("Só desta fração.", "k3J9xQ2mZa"),
      supplierId: p("Só deste fornecedor.", "s8Lw02KdPq"),
      chargeType: p("Só desta origem.", "expense"),
      search: p("Texto no código, na descrição ou na fração.", "elevador"),
      page: p("Página, a começar em 1.", 1),
      perPage: p("Quantas por página. Por omissão, 500.", 100),
    },
    returns: "Cobrança ou despesa",
    list: true,
  },
  {
    method: "GET",
    path: "/charges/:chargeId",
    title: "Ver uma cobrança ou despesa",
    when: "Quando já tens o id.",
    returns: "Cobrança ou despesa",
  },
  {
    method: "POST",
    path: "/charges",
    title: "Criar uma despesa",
    when: "Para registar uma conta a pagar, por exemplo a partir da foto de uma fatura. Fica por " +
      "pagar (`open`) e conta logo nos relatórios; não faz nenhum pagamento.",
    limits: "Uma key não altera nem cancela despesas: um engano corrige-se na aplicação.",
    body: expenseBody,
    returns: "Cobrança ou despesa",
    omits: ["unit", "supplier", "account", "recoveredAmount"],
  },
  {
    method: "GET",
    path: "/charges/:chargeId/attachments",
    title: "Ver os anexos de uma despesa",
    when: "Para saber se a fatura já lá está. Para ler a fatura, descarrega o anexo.",
    returns: "Anexo",
    list: true,
  },
  {
    method: "GET",
    path: "/charges/:chargeId/attachments/:attachmentId",
    title: "Descarregar um anexo de uma despesa",
    when: "Para reler a fatura: devolve o ficheiro tal como está guardado.",
    limits: DOWNLOAD_LIMITS,
    returns: "Anexo",
    download: "charge",
  },
  {
    method: "POST",
    path: "/charges/:chargeId/attachments",
    title: "Anexar a fatura",
    when: "Para guardar a foto ou o PDF na despesa. Um ficheiro por pedido.",
    limits: `JPEG, PNG, WEBP, HEIC ou PDF, até ${env.upload.maxFileSizeMb} MB tal como o envias. ` +
      "Abaixo disso, as fotos JPEG e PNG grandes são reduzidas e guardadas em JPEG: não " +
      "precisas de as tratar. Acima, converte-o para JPEG antes ou pede à pessoa que o anexe " +
      "na aplicação.",
    body: { file: req("O ficheiro, com o seu tipo.", "fatura.jpg") },
    upload: true,
    returns: "Anexo",
  },
  {
    method: "GET",
    path: "/suppliers",
    title: "Listar fornecedores",
    when: "Para obter o id de um fornecedor ou saber quem presta serviços.",
    limits: "NIF, nome legal e contactos vêm mascarados.",
    returns: "Fornecedor",
    list: true,
  },
  {
    method: "GET",
    path: "/suppliers/:supplierId",
    title: "Ver um fornecedor",
    when: "Quando já tens o id, por exemplo para confirmar o que criaste.",
    limits: "NIF, nome legal e contactos vêm mascarados.",
    returns: "Fornecedor",
  },
  {
    method: "POST",
    path: "/suppliers",
    title: "Criar um fornecedor",
    when: "Quando a fatura é de um fornecedor que ainda não existe. Procura-o antes em " +
      "`GET /suppliers`, pelo nome comercial.",
    limits: "Se o NIF já for de outro fornecedor do condomínio, a resposta é 409 " +
      "`SUPPLIER_EXISTS`, com o id dele na mensagem: usa esse, mas mostra-o à pessoa antes de " +
      "continuar, porque o nome pode ser outro. Uma key não altera fornecedores " +
      "nem lhes grava contactos.",
    body: supplierBody,
    returns: "Fornecedor",
  },
  {
    method: "GET",
    path: "/chart_of_accounts",
    title: "Listar rubricas",
    when: "Para obter o `accountId` de uma linha de orçamento ou perceber uma despesa.",
    returns: "Rubrica",
    list: true,
  },
  {
    method: "GET",
    path: "/recurring_templates",
    title: "Listar lançamentos recorrentes",
    when: "Para ver contratos e gastos que se repetem.",
    returns: "Lançamento recorrente",
    list: true,
  },
  {
    method: "GET",
    path: "/budgets",
    title: "Listar orçamentos",
    when: "Para ver orçamentos de vários anos, já com as linhas.",
    returns: "Orçamento",
    list: true,
  },
  {
    method: "GET",
    path: "/budgets/:budgetId",
    title: "Ver um orçamento",
    when: "Quando já tens o id, ou para conferir um rascunho depois de o alterar.",
    returns: "Orçamento",
  },
  {
    method: "POST",
    path: "/budgets",
    title: "Criar um rascunho de orçamento",
    when: "Para preparar a proposta de um ano. Nasce sempre em rascunho; aprovar e emitir quotas " +
      "faz-se na aplicação.",
    limits: "Podem existir vários do mesmo ano: confirma em `GET /budgets` antes de criar outro.",
    body: {
      year: req("Ano, de 2000 a 2100.", 2027),
      ...budgetBody,
      parentBudgetId: p(
        "Orçamento principal do mesmo ano. Se vier, este é suplementar e `installments` é " +
          "obrigatório.",
        "b5Yh77NcXe",
      ),
    },
    returns: "Orçamento",
  },
  {
    method: "PATCH",
    path: "/budgets/:budgetId",
    title: "Alterar um rascunho de orçamento",
    when: "Para mudar o título, a percentagem do fundo ou as prestações.",
    limits: draftOnly,
    body: budgetBody,
    returns: "Orçamento",
  },
  {
    method: "POST",
    path: "/budgets/:budgetId/lines",
    title: "Acrescentar uma linha a um rascunho",
    when: "Para prever o valor anual de uma rubrica.",
    limits: draftOnly,
    body: {
      accountId: req("Rubrica, de `GET /chart_of_accounts`.", "a7Tn51RvBc"),
      annualAmount: req("Valor do ano, em cêntimos, sem casas decimais.", 180000),
      notes: p("Notas.", "Contrato revisto em janeiro."),
    },
    returns: "Linha de orçamento",
  },
  {
    method: "PATCH",
    path: "/budgets/:budgetId/lines/:lineId",
    title: "Alterar uma linha de um rascunho",
    when: "Para corrigir o valor ou as notas de uma linha.",
    limits: draftOnly,
    body: {
      annualAmount: p("Valor do ano, em cêntimos, sem casas decimais.", 195000),
      notes: p("Notas.", "Contrato revisto em janeiro."),
    },
    returns: "Linha de orçamento",
  },
  {
    method: "GET",
    path: "/tickets",
    title: "Listar ocorrências",
    when: "Para ver pedidos e avarias do prédio.",
    limits: "Os comentários só vêm ao pedir uma ocorrência pelo id.",
    query: {
      status: p("`open`, `in_progress`, `resolved` ou `closed`.", "open"),
      category: p(`Uma de: ${oneOf(TICKET_CATEGORIES)}.`, "lighting"),
      priority: p("`low`, `normal`, `high` ou `urgent`.", "high"),
      unitId: p("Só desta fração.", "k3J9xQ2mZa"),
    },
    returns: "Ocorrência",
    list: true,
  },
  {
    method: "GET",
    path: "/tickets/:ticketId",
    title: "Ver uma ocorrência",
    when: "Para ler a ocorrência com os comentários.",
    returns: "Ocorrência",
  },
  {
    method: "POST",
    path: "/tickets",
    title: "Criar uma ocorrência",
    when: "Para registar um pedido ou avaria. Fica visível só à administração.",
    body: ticketBody,
    returns: "Ocorrência",
  },
  {
    method: "PATCH",
    path: "/tickets/:ticketId",
    title: "Alterar uma ocorrência",
    when:
      "Para corrigir ou completar uma ocorrência. Mudar o estado, a fração ou quem a vê faz-se " +
      "na aplicação, porque avisa ou mostra a outras pessoas.",
    limits: "Se a ocorrência já é visível aos condóminos, eles veem o texto novo.",
    body: {
      ...optionalAll(ticketTexts),
      resolutionNotes: p("O que foi feito, até 5000 caracteres.", "Lâmpada trocada."),
    },
    returns: "Ocorrência",
  },
  {
    method: "GET",
    path: "/pathologies",
    title: "Listar patologias",
    when: "Para ver os problemas de construção registados no prédio.",
    returns: "Patologia",
    list: true,
  },
  {
    method: "GET",
    path: "/pathologies/:pathologyId",
    title: "Ver uma patologia",
    when: "Quando já tens o id.",
    returns: "Patologia",
  },
  {
    method: "POST",
    path: "/pathologies",
    title: "Criar uma patologia em rascunho",
    when: "Para registar um problema de construção. Nasce em rascunho, só a administração a vê.",
    body: pathologyBody,
    returns: "Patologia",
    omits: ["units"],
  },
  {
    method: "PATCH",
    path: "/pathologies/:pathologyId",
    title: "Alterar uma patologia",
    when: "Para corrigir ou completar o registo. Mudar o estado faz-se na aplicação.",
    limits: "Se já não está em rascunho, os condóminos veem o texto novo.",
    body: optionalAll(pathologyBody),
    returns: "Patologia",
    omits: ["units"],
  },
  {
    method: "GET",
    path: "/inspection-items",
    title: "Listar itens de inspeção",
    when: "Para ver o que tem inspeção obrigatória, a inspeção atual de cada um e quando vence.",
    query: {
      status: p("`ok`, `due_soon`, `expired`, `missing` ou `inactive`.", "due_soon"),
    },
    returns: "Item de inspeção",
    list: true,
    omits: ["inspections"],
  },
  {
    method: "GET",
    path: "/inspection-items/:itemId",
    title: "Ver um item de inspeção",
    when: "Quando já tens o id e queres o histórico das inspeções.",
    returns: "Item de inspeção",
  },
  {
    method: "POST",
    path: "/inspection-items",
    title: "Criar um item de inspeção",
    when: "Para algo novo com inspeção obrigatória. Nasce ativo: os condóminos veem-no e, sem " +
      'inspeção registada, conta como "sem inspeção" nos avisos. Para criar inativo, envia ' +
      "`isActive: false`.",
    limits: "Antes de criar, diz à pessoa se o item vai ficar ativo ou inativo.",
    body: inspectionItemBody,
    returns: "Item de inspeção",
  },
  {
    method: "PATCH",
    path: "/inspection-items/:itemId",
    title: "Alterar um item de inspeção",
    when: "Para mudar o nome, a periodicidade, o aviso ou as notas, ou para ativar e desativar.",
    limits: "Se está ativo, os condóminos veem o nome novo. Ativar (`isActive: true`) torna o " +
      "item visível aos condóminos e liga os avisos; desativar esconde-o e desliga-os. O " +
      "histórico de inspeções não muda. Antes de enviar, diz à pessoa se o item vai ficar " +
      "ativo ou inativo.",
    body: {
      ...optionalAll(inspectionItemBody),
      isActive: p("`true` ativa o item, `false` desativa-o.", true),
    },
    returns: "Item de inspeção",
  },
  {
    method: "POST",
    path: "/inspection-items/:itemId/inspections",
    title: "Registar uma inspeção",
    when: "Quando a inspeção foi feita: passa a ser a atual se for a mais recente.",
    limits: "Se o item está ativo, os condóminos veem a data e a empresa.",
    body: inspectionBody,
    returns: "Inspeção",
  },
  {
    method: "PATCH",
    path: "/inspection-items/:itemId/inspections/:inspectionId",
    title: "Corrigir uma inspeção",
    when: "Para corrigir a data, a validade, a empresa ou as observações.",
    limits: "Se o item está ativo, os condóminos veem a alteração.",
    body: optionalAll(inspectionBody),
    returns: "Inspeção",
  },
  {
    method: "GET",
    path: "/bank-accounts/with-stats",
    title: "Contas bancárias",
    when: "Para saber que contas há, o saldo de cada uma e quantos movimentos faltam conciliar.",
    returns: "Conta bancária",
    list: true,
  },
  {
    method: "GET",
    path: "/bank-accounts/:bankAccountId",
    title: "Ver uma conta bancária",
    when: "Quando já tens o id. O saldo atual só vem na lista.",
    returns: "Conta bancária",
    omits: ["txCount", "pendingCount", "currentBalanceCents"],
  },
  {
    method: "GET",
    path: "/bank-accounts/balances",
    title: "Saldos do banco",
    when: "Para o dinheiro disponível, separado entre a conta corrente e o fundo comum de reserva.",
    returns: "Saldos do banco",
  },
  {
    method: "GET",
    path: "/bank_transactions/activity_summary",
    title: "Resumo do banco",
    when: "Para entradas e saídas por mês e o número de movimentos por conciliar.",
    returns: "Resumo do banco",
  },
  {
    method: "GET",
    path: "/bank_transactions",
    title: "Listar movimentos do banco",
    when: "Para ver o que entrou e saiu, e o que falta conciliar (`status=unreconciled,partial`).",
    limits: "Os mais recentes primeiro. Sem `page` devolve até 500. Com `page`, a resposta traz " +
      "`pagination`.",
    query: {
      status: p("Um ou mais estados, separados por vírgulas.", "unreconciled,partial"),
      year: p("Ano do movimento.", 2026),
      bankAccountId: p("Só desta conta.", "b2Kq09LmTs"),
      page: p("Página, a começar em 1.", 1),
      perPage: p("Quantos por página. Por omissão, 500.", 100),
    },
    returns: "Movimento do banco",
    list: true,
  },
  {
    method: "GET",
    path: "/bank_transactions/:id",
    title: "Ver um movimento do banco",
    when: "Quando já tens o id.",
    returns: "Movimento do banco",
  },
  {
    method: "GET",
    path: "/settlements",
    title: "Listar conciliações",
    when: "Para saber que cobrança, despesa ou fração um movimento do banco pagou " +
      "(`bankTransactionId`), ou como foi paga uma cobrança ou despesa (`chargeId`).",
    limits: "Devolve até 1000. Ignora as `reversed`.",
    query: {
      bankTransactionId: p("Um ou mais movimentos, separados por vírgulas.", "m5Rt71KcWq"),
      chargeId: p("Só as desta cobrança, despesa ou crédito.", "c4Rt81MnZs"),
      unitId: p("Só as desta fração.", "k3J9xQ2mZa"),
      dateFrom: p("Desde esta data, inclusive.", "2026-01-01"),
      dateTo: p("Até esta data, inclusive.", "2026-12-31"),
    },
    returns: "Conciliação",
    list: true,
  },
  {
    method: "GET",
    path: "/receipts",
    title: "Listar recibos",
    when: "Para ver os recibos passados às frações.",
    limits: "Os mais recentes primeiro. Com `page`, a resposta traz `pagination`.",
    query: {
      year: p("Ano da numeração.", 2026),
      unitId: p("Só desta fração.", "k3J9xQ2mZa"),
      voided: p("`true` só os anulados, `false` sem os anulados.", "false"),
      page: p("Página, a começar em 1.", 1),
      perPage: p("Quantos por página.", 100),
    },
    returns: "Recibo",
    list: true,
  },
  {
    method: "GET",
    path: "/receipts/:receiptId",
    title: "Ver um recibo",
    when: "Quando já tens o id.",
    returns: "Recibo",
  },
  {
    method: "GET",
    path: "/receipts/pending",
    title: "Recibos por emitir",
    when: "Para saber que pagamentos conciliados ainda não têm recibo.",
    returns: "Recibo por emitir",
    list: true,
  },
  {
    method: "GET",
    path: "/receipts/skipped",
    title: "Recibos dispensados",
    when: "Para os pagamentos em que se decidiu não passar recibo.",
    returns: "Recibo dispensado",
    list: true,
  },
  {
    method: "GET",
    path: "/insurance",
    title: "Listar apólices",
    when: "Para ver os seguros das frações: seguradora, vigência e estado.",
    query: {
      status: p("Só neste estado.", "active"),
      unitId: p("Só desta fração.", "k3J9xQ2mZa"),
    },
    returns: "Apólice",
    list: true,
  },
  {
    method: "GET",
    path: "/insurance/:policyId",
    title: "Ver uma apólice",
    when: "Quando já tens o id.",
    returns: "Apólice",
    omits: ["kind", "adminDocumented"],
  },
  {
    method: "GET",
    path: "/insurance/units-status",
    title: "Seguro de cada fração",
    when: "Para saber que frações têm o seguro em dia, a vencer, vencido ou por entregar.",
    query: { unitId: p("Só desta fração.", "k3J9xQ2mZa") },
    returns: "Seguro da fração",
    list: true,
  },
  {
    method: "GET",
    path: "/assemblies",
    title: "Listar assembleias",
    when: "Para ver as assembleias, marcadas e realizadas.",
    query: { status: p("Só neste estado.", "held") },
    returns: "Assembleia",
    list: true,
    omits: ["agendaItems", "attendeeSummary", "presidentOccupant", "secretaryOccupant"],
  },
  {
    method: "GET",
    path: "/assemblies/:assemblyId",
    title: "Ver uma assembleia",
    when: "Para a ordem de trabalhos, as votações e o quórum.",
    returns: "Assembleia",
  },
  {
    method: "GET",
    path: "/assemblies/:assemblyId/attendees",
    title: "Presenças numa assembleia",
    when: "Para saber que frações estiveram presentes ou representadas.",
    returns: "Presença",
    list: true,
  },
  {
    method: "GET",
    path: "/assemblies/:assemblyId/attachments",
    title: "Anexos de uma assembleia",
    when: "Para saber que ficheiros há. Para ler um, descarrega-o.",
    returns: "Ficheiro",
    list: true,
  },
  {
    method: "GET",
    path: "/assemblies/:assemblyId/attachments/:attachmentId",
    title: "Descarregar um anexo de uma assembleia",
    when: "Para ler a convocatória, a ata ou outro ficheiro da assembleia.",
    limits: DOWNLOAD_LIMITS,
    returns: "Ficheiro",
    download: "assembly",
  },
  {
    method: "GET",
    path: "/document-folders",
    title: "Listar pastas de documentos",
    when: "Para ver como estão arrumados os documentos do condomínio (atas, regulamento, " +
      "relatórios de contas, plantas) e quantos há em cada pasta.",
    returns: "Pasta de documentos",
    list: true,
    omits: ["documents"],
  },
  {
    method: "GET",
    path: "/document-folders/:folderId",
    title: "Ver uma pasta de documentos",
    when: "Para os documentos de uma pasta, cada um com nome, data, nota e o nome do ficheiro, " +
      "o mais recente primeiro.",
    returns: "Pasta de documentos",
  },
  {
    method: "GET",
    path: "/documents/:documentId",
    title: "Ver um documento",
    when: "Quando já tens o id.",
    returns: "Documento",
  },
  {
    method: "GET",
    path: "/documents/:documentId/file",
    title: "Descarregar um documento",
    when: "Para ler uma ata, o regulamento ou outro documento: devolve o ficheiro tal como " +
      "está guardado.",
    limits: DOWNLOAD_LIMITS,
    returns: "Documento",
    download: "document",
  },
  {
    method: "GET",
    path: "/billing-reminders/overdue",
    title: "Frações em atraso",
    when: "Para saber quem tem valores vencidos e se já recebeu lembrete.",
    returns: "Frações em atraso",
  },
  {
    method: "GET",
    path: "/fcr-transfers",
    title: "Transferências do fundo de reserva",
    when: "Para o dinheiro que passou entre a conta corrente e o fundo comum de reserva.",
    returns: "Transferência do fundo de reserva",
    list: true,
  },
  {
    method: "GET",
    path: "/units/:unitId/payment-plans",
    title: "Planos de pagamento de uma fração",
    when: "Para os acordos de pagamento de uma dívida.",
    returns: "Plano de pagamento",
    list: true,
  },
  {
    method: "GET",
    path: "/occupants",
    title: "Listar ocupantes",
    when: "Para as pessoas e empresas ligadas ao condomínio. Os dados pessoais vêm mascarados.",
    query: { isActive: p("`true` só os ativos.", "true") },
    returns: "Ocupante",
    list: true,
  },
  {
    method: "GET",
    path: "/occupants/:occupantId",
    title: "Ver um ocupante",
    when: "Quando já tens o id.",
    returns: "Ocupante",
  },
  {
    method: "GET",
    path: "/units/:unitId/occupants",
    title: "Ocupantes de uma fração",
    when: "Para saber quem é proprietário, inquilino ou residente, e desde quando.",
    returns: "Ligação a uma fração",
    list: true,
  },
  {
    method: "GET",
    path: "/units/:unitId/occupants/:unitOccupantId",
    title: "Ver uma ligação a uma fração",
    when: "Quando já tens o id.",
    returns: "Ligação a uma fração",
  },
  {
    method: "GET",
    path: "/dashboard/metrics",
    title: "Indicadores de cobrança",
    when: "Para uma visão rápida de quantas quotas estão pagas.",
    query: { ...yearQuery, month: p("Mês do valor recebido.", "2026-03") },
    returns: "Indicadores",
  },
  {
    method: "GET",
    path: "/reports/budget-execution",
    title: "Execução do orçamento",
    when: "Para comparar o previsto com o gasto, rubrica a rubrica.",
    query: yearQuery,
    returns: "Execução do orçamento",
  },
  {
    method: "GET",
    path: "/reports/assembly-execution",
    title: "Execução por assembleia",
    when: "Para ver o que cada assembleia aprovou, quanto se gastou e quanto se cobrou.",
    returns: "Execução por assembleia",
  },
  {
    method: "GET",
    path: "/reports/annual-accounts",
    title: "Contas do ano",
    when: "Para o resumo que vai à assembleia ordinária.",
    query: yearQuery,
    returns: "Contas do ano",
  },
  {
    method: "GET",
    path: "/reports/cashflow",
    title: "Previsão de caixa",
    when: "Para saber se o dinheiro chega nos próximos meses.",
    query: { months: p("Meses a prever, de 1 a 36. Por omissão, 12.", 6) },
    returns: "Previsão de caixa",
  },
  {
    method: "GET",
    path: "/reports/cash-movements",
    title: "Movimentos do ano",
    when: "Para entradas e saídas somadas por mês e por rubrica.",
    query: yearQuery,
    returns: "Movimentos do ano",
  },
];

export function responseShape(route: ApiKeyRoute): Shape {
  return Object.fromEntries(
    Object.entries(ENTITIES[route.returns]).filter(([key]) => !route.omits?.includes(key)),
  );
}

const byPattern = new Map(
  API_KEY_ROUTES.map((r) => [`${r.method} ${API_KEY_BASE_PATH}${r.path}`, r]),
);

/** Rota aberta a keys para este método e padrão do router; undefined = recusar. */
export function findApiKeyRoute(method: string, pattern: string): ApiKeyRoute | undefined {
  return byPattern.get(`${method} ${pattern}`);
}

// Categorias novas no schema têm de ser explicadas à IA.
export const CATEGORY_TEXTS = [
  [TICKET_CATEGORIES, ticketCategories],
  [PATHOLOGY_CATEGORIES, pathologyCategories],
] as const;
