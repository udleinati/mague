// O que uma API key vê de cada entidade: só sai o que está aqui descrito. A mesma
// descrição filtra a resposta, mascara e gera a documentação. Ver ADR 0042.

/** Nome, email e NIF saem com o início e o fim (`M***a S***s`); o telefone só como `***`. */
export type MaskKind = "name" | "email" | "nif" | "phone" | "iban";

export interface Field {
  text: string;
  example?: unknown;
  /** Dado pessoal: sai mascarado conforme o tipo. */
  masked?: MaskKind;
  /** Descrição do banco: só ficam as palavras do banco e os nomes dos fornecedores. */
  bank?: true;
  /** Objeto (ou lista de objetos, com `list`). */
  of?: Shape;
  list?: true;
}
export type Shape = Record<string, Field>;

const f = (text: string, example: unknown): Field => ({ text, example });
const MASKED_EXAMPLE: Record<MaskKind, string> = {
  name: "M***a S***s",
  email: "m***s@g***.com",
  nif: "2***91",
  phone: "***",
  iban: "PT50***0154",
};
const hidden = (text: string, masked: MaskKind): Field => ({
  text,
  example: MASKED_EXAMPLE[masked],
  masked,
});
const obj = (text: string, of: Shape): Field => ({ text, of });
const list = (text: string, of: Shape): Field => ({ text, of, list: true });

const id = f("Identificador, usado nos endereços e nas ligações entre registos.", "k3J9xQ2mZa");
const createdAt = f("Data e hora da criação.", "2026-03-02T10:15:00.000Z");
const updatedAt = f("Data e hora da última alteração.", "2026-03-02T10:15:00.000Z");
const isActive = f("`false` quando deixou de estar em uso.", true);
const notes = f("Notas em texto livre.", "Confirmar com a empresa antes de maio.");

const unitRef: Shape = {
  id,
  designation: f("Letra ou nome da fração.", "B"),
  identifier: f("Localização da fração no prédio.", "1º Esq"),
};
const supplierRef: Shape = {
  id,
  name: f("Nome comercial do fornecedor.", "Elevadores Exemplo"),
  nif: hidden("NIF do fornecedor.", "nif"),
};

export const unit: Shape = {
  ...unitRef,
  unitType: f("`residential` (habitação) ou `commercial` (comércio).", "residential"),
  permillage: f("Permilagem da fração no prédio, em texto.", "52.5000"),
  floor: f("Piso.", "1"),
  door: f("Porta.", "Esq"),
  block: f("Bloco ou entrada.", "12"),
  description: f("Descrição da fração.", "T2 com arrecadação"),
  isActive,
  occupants: list("Pessoas ligadas à fração. Os dados pessoais vêm mascarados.", {
    relationshipType: f(
      "`owner` (proprietário), `tenant` (inquilino) ou `resident` (outro residente).",
      "owner",
    ),
    startDate: f("Início da ligação à fração.", "2020-01-01"),
    endDate: f("Fim da ligação; vazio se ainda vale.", null),
    occupant: obj("A pessoa.", {
      id,
      name: hidden("Nome.", "name"),
      email: hidden("Email.", "email"),
      phone: hidden("Telefone.", "phone"),
      nif: hidden("NIF.", "nif"),
    }),
  }),
  balance: obj("Saldo atual da fração.", {
    openDebtCents: f("Total por pagar, em cêntimos.", 12500),
    overdueDebtCents: f("Parte por pagar já vencida, em cêntimos.", 4500),
    openCreditCents: f("Crédito a favor da fração, em cêntimos.", 0),
    netCents: f("Dívida menos crédito: positivo deve, negativo tem a haver.", 12500),
  }),
  hasActivePlan: f("Tem um plano de pagamento em vigor.", false),
  createdAt,
  updatedAt,
};

const chargeStatus = f(
  "`open` (por pagar), `partial` (paga em parte), `paid` (paga), `overdue` (vencida), " +
    "`cancelled` (cancelada) ou `disputed` (contestada).",
  "open",
);
const competencePeriod = f("Mês a que diz respeito.", "2026-03");

export const charge: Shape = {
  id,
  code: f("Código visível: `D` nas despesas, `R` nas cobranças.", "D0045"),
  kind: f("`payable` (despesa a pagar) ou `receivable` (cobrança a uma fração).", "payable"),
  nature: f("`debit` (valor devido) ou `credit` (valor a favor).", "debit"),
  scope: f("`unit` (de uma fração) ou `condominium` (de todo o prédio).", "condominium"),
  chargeType: f(
    "Origem, em texto livre. Comuns: `quota`, `extraordinary_quota` (quota extra), " +
      "`refacturation` (despesa passada a uma fração), `expense` (despesa).",
    "expense",
  ),
  status: chargeStatus,
  issueDate: f("Data de emissão.", "2026-03-01"),
  dueDate: f("Data limite de pagamento.", "2026-03-31"),
  competencePeriod,
  originalAmount: f("Valor total, em cêntimos.", 15990),
  settledAmount: f("Valor já pago, em cêntimos.", 0),
  openAmount: f("Valor por pagar, em cêntimos.", 15990),
  recoveredAmount: f(
    "Numa despesa, o que voltou ao condomínio (passado a frações ou devolvido), em cêntimos.",
    0,
  ),
  description: f("Descrição em texto livre.", "Manutenção do elevador - março"),
  note: f("Nota interna da administração, em texto livre.", "Fatura em papel no arquivo."),
  invoiceNumber: f("Número da fatura do fornecedor.", "FT 2026/118"),
  documentNumber: f("Número de outro documento associado.", null),
  paymentMethod: f(
    "`manual`, `direct_debit` (débito direto) ou `auto_transfer` (transferência automática).",
    "manual",
  ),
  cancellationReason: f("Motivo do cancelamento, se foi cancelada.", null),
  budgetId: f("Orçamento a que a despesa foi ligada à mão; vazio na maioria.", null),
  unitId: f("Fração, quando é de uma só.", null),
  unit: obj("Resumo da fração; vazio quando é de todo o prédio.", unitRef),
  supplierId: f("Fornecedor.", "s8Lw02KdPq"),
  supplier: obj("Resumo do fornecedor.", supplierRef),
  accountId: f("Rubrica de despesa.", "a7Tn51RvBc"),
  account: obj("Resumo da rubrica.", {
    id,
    code: f("Código da rubrica.", "5.1.2"),
    name: f("Nome da rubrica.", "Elevadores"),
    type: f("Tipo, como em Rubrica.", "expense"),
  }),
  createdAt,
  updatedAt,
};

// Sem o nome do ficheiro: costuma ter nomes de pessoas, e com `_` a máscara não os apanha.
export const attachment: Shape = {
  id,
  chargeId: f("Despesa a que pertence.", "c4Rt81MnZs"),
  mimeType: f("Tipo do ficheiro guardado.", "image/jpeg"),
  fileSize: f("Tamanho guardado, em bytes.", 412300),
  createdAt,
};

export const supplier: Shape = {
  id,
  name: f("Nome comercial.", "Elevadores Exemplo"),
  legalName: hidden("Nome legal (pode ser o de uma pessoa).", "name"),
  nif: hidden("NIF.", "nif"),
  contactName: hidden("Pessoa de contacto.", "name"),
  contactEmail: hidden("Email de contacto.", "email"),
  contactPhone: hidden("Telefone de contacto.", "phone"),
  accountId: f("Rubrica habitual deste fornecedor.", "a7Tn51RvBc"),
  notes,
  isActive,
  createdAt,
  updatedAt,
};

export const account: Shape = {
  id,
  code: f("Código. O ponto indica o nível: `5.1.2` está dentro de `5.1`.", "5.1.2"),
  name: f("Nome.", "Elevadores"),
  type: f(
    "`expense` (gasto), `revenue` (receita), `asset` (bens e dinheiro), " +
      "`liability` (valores a pagar) ou `equity` (fundos próprios).",
    "expense",
  ),
  parentCode: f("Código da rubrica acima.", "5.1"),
  description: f("Explicação da rubrica.", "Manutenção e reparação de elevadores"),
  isGlobal: f("`true` se é comum a todos os condomínios; `false` se é só deste.", true),
  isActive,
};

export const budgetLine: Shape = {
  id,
  budgetId: f("Orçamento a que pertence.", "b5Yh77NcXe"),
  accountId: f("Rubrica.", "a7Tn51RvBc"),
  categoryName: f("Nome da rubrica.", "Elevadores"),
  annualAmount: f("Valor previsto para o ano, em cêntimos.", 180000),
  notes,
  createdAt,
};

const budgetType = f("`principal` (do ano) ou `suplementar` (obra ou gasto extra).", "principal");
const budgetStatus = f(
  "`draft` (rascunho), `approved` (aprovado) ou `not_approved` (não aprovado).",
  "draft",
);
const installments = f("Número de prestações; só nos suplementares.", null);

export const budget: Shape = {
  id,
  year: f("Ano, em texto.", "2027"),
  type: budgetType,
  status: budgetStatus,
  notes: f("Título ou notas, em texto livre.", "Orçamento ordinário 2027"),
  parentBudgetId: f("Orçamento principal, quando este é suplementar.", null),
  installments,
  fcrPercentage: f("Percentagem para o fundo comum de reserva, em texto.", "10.00"),
  totalAmount: f("Soma das linhas, em cêntimos.", 180000),
  fcrAmount: f("Valor do fundo comum de reserva, em cêntimos, por cima da soma.", 18000),
  approvedAt: f("Data da aprovação.", null),
  quotasGeneratedAt: f("Data em que as quotas foram emitidas.", null),
  lines: list("Linhas do orçamento, por rubrica.", {
    ...budgetLine,
    categoryCode: f("Código da rubrica.", "5.1.2"),
    categoryDescription: f("Explicação da rubrica.", "Manutenção e reparação de elevadores"),
  }),
  createdAt,
  updatedAt,
};

const intervalType = f(
  "`monthly` (mensal), `bimonthly` (2 meses), `quarterly` (3 meses), " +
    "`semiannual` (6 meses) ou `annual` (anual).",
  "monthly",
);

export const recurring: Shape = {
  id,
  kind: f("`payable` (despesa a pagar) ou `receivable` (a receber).", "payable"),
  description: f("Descrição.", "Contrato de limpeza"),
  amount: f("Valor de cada vez, em cêntimos.", 9500),
  intervalType,
  dayOfMonth: f("Dia do mês em que é lançada.", 1),
  paymentMethod: f(
    "`manual`, `direct_debit` (débito direto) ou `auto_transfer` (transferência automática).",
    "direct_debit",
  ),
  startDate: f("Início.", "2026-01-01"),
  endDate: f("Fim; vazio se não tem.", null),
  nextRunDate: f("Próximo lançamento.", "2026-04-01"),
  lastGeneratedAt: f("Último lançamento.", "2026-03-01T06:00:00.000Z"),
  accountId: f("Rubrica.", "a7Tn51RvBc"),
  supplierId: f("Fornecedor.", "s8Lw02KdPq"),
  unitId: f("Fração, quando é de uma só.", null),
  notes,
  isActive,
  createdAt,
  updatedAt,
};

const author: Shape = { email: hidden("Email de quem escreveu.", "email") };
const ticketStatus =
  "`open` (aberta), `in_progress` (em curso), `resolved` (resolvida) ou `closed` (fechada)";

export const ticket: Shape = {
  id,
  code: f("Código visível.", "T012"),
  title: f("Título.", "Lâmpada fundida no 2º andar"),
  description: f("Descrição em texto livre.", "A luz do patamar não acende."),
  category: f("Categoria. Valores em `POST /tickets`.", "lighting"),
  priority: f("`low`, `normal`, `high` ou `urgent`.", "normal"),
  status: f(`Estado: ${ticketStatus}.`, "open"),
  visibility: f(
    "Quem vê: `admin_only` (administração), `admin_unit` (administração e a fração) ou " +
      "`public` (todos os condóminos).",
    "admin_only",
  ),
  location: f("Local no prédio.", "Patamar do 2º andar"),
  unitId: f("Fração ligada.", null),
  pathologyId: f("Patologia ligada.", null),
  resolutionNotes: f("O que foi feito para resolver.", null),
  resolvedAt: f("Data e hora da resolução.", null),
  submittedBy: obj("Quem registou.", author),
  comments: list("Comentários. Na listagem vem sempre vazio; pede a ocorrência pelo id.", {
    id,
    comment: f("Texto do comentário.", "Eletricista chamado."),
    isInternal: f("`true` se só a administração o vê.", true),
    statusFrom: f("Estado anterior, quando o comentário regista uma mudança.", null),
    statusTo: f("Estado novo, quando o comentário regista uma mudança.", null),
    submittedBy: obj("Quem escreveu.", author),
    createdAt,
  }),
  createdAt,
  updatedAt,
};

export const pathology: Shape = {
  id,
  code: f("Código visível.", "P003"),
  title: f("Título.", "Fissura na fachada norte"),
  description: f("Descrição em texto livre, com o local.", "Cerca de 40 cm, junto à janela."),
  category: f("Tipo de problema. Valores em `POST /pathologies`.", "crack"),
  status: f(
    "`draft` (rascunho, só a administração vê), `identified` (identificada), " +
      "`awaiting_quotes` (à espera de propostas), `quote_approved` (proposta aprovada), " +
      "`awaiting_repair_start` (à espera da obra), `in_repair` (em obra), " +
      "`resolved` (resolvida) ou `dismissed` (arquivada).",
    "draft",
  ),
  affectsCommonArea: f("Afeta as partes comuns.", true),
  units: list("Frações afetadas.", unitRef),
  detectedAt: f("Data em que foi detetada.", "2026-02-10"),
  resolvedAt: f("Data da resolução.", null),
  resolutionNotes: f("O que foi feito para resolver.", null),
  dismissedAt: f("Data do arquivamento.", null),
  dismissedReason: f("Motivo do arquivamento.", null),
  createdAt,
  updatedAt,
};

export const inspection: Shape = {
  id,
  code: f("Código visível.", "I004"),
  category: f("Tipo de vistoria. Valores em `POST /inspections`.", "elevator"),
  description: f("Descrição.", "Inspeção periódica do elevador"),
  lastDoneDate: f("Última vez que foi feita.", "2025-06-15"),
  validUntil: f("Validade.", "2027-06-15"),
  notifyDaysBefore: f("Dias antes do fim da validade em que o aviso aparece.", 30),
  status: f(
    "`ok` (em dia), `due_soon` (a vencer), `expired` (vencida) ou `inactive` (inativa).",
    "ok",
  ),
  supplierId: f("Fornecedor.", "s8Lw02KdPq"),
  supplier: obj("Resumo do fornecedor.", supplierRef),
  notes,
  isActive,
  createdAt,
  updatedAt,
};

export const metrics: Shape = {
  year: f("Ano das cobranças contadas.", 2026),
  month: f("Mês do valor recebido.", "2026-03"),
  totalIssued: f("Número de cobranças emitidas às frações no ano.", 240),
  totalPaidCount: f("Quantas estão pagas.", 198),
  collectionRate: f("Percentagem de cobranças pagas (por número, não por valor).", 83),
  paidThisMonthCents: f("Valor das cobranças desse mês já pagas, em cêntimos.", 152000),
};

// ─── Relatórios ─────────────────────────────────────────────────────────────
const years = f("Anos com dados.", [2026, 2025]);
const year = f("Ano do relatório.", 2026);
const purse: Shape = {
  ordinaryCents: f("Conta corrente, em cêntimos.", 840000),
  fcrCents: f("Fundo comum de reserva, em cêntimos.", 310000),
  totalCents: f("Total, em cêntimos.", 1150000),
};
const opening = obj("Saldo no início.", {
  ...purse,
  openedOn: f("Data do saldo de abertura, se foi lançado nesse ano.", null),
});
const closing = obj("Saldo no fim.", purse);
const cash = obj("Dinheiro do condomínio no ano.", {
  opening,
  closing,
  inCents: f("Entradas, em cêntimos.", 2100000),
  outCents: f("Saídas, em cêntimos.", 1950000),
});
const execution: Shape = {
  approvedCents: f("Valor aprovado, em cêntimos.", 1800000),
  fcrReinforcementCents: f("Reforço vindo do fundo comum de reserva, em cêntimos.", 0),
  budgetedCents: f("Previsto: aprovado mais reforço, em cêntimos.", 1800000),
  grossCents: f("Total das faturas, em cêntimos.", 1620000),
  recoveredCents: f("O que voltou ao condomínio, em cêntimos.", 20000),
  actualCents: f("Gasto: faturas menos o que voltou, em cêntimos.", 1600000),
  varianceCents: f("Previsto menos gasto, em cêntimos; negativo passou do previsto.", 200000),
  executionPct: f("Percentagem gasta do previsto.", 89),
  ambiguousCents: f(
    "Despesas que podiam ser de mais do que um orçamento; não estão no gasto.",
    0,
  ),
  ambiguousCount: f("Quantas despesas estão nessa situação.", 0),
  openPayableCents: f("Despesas ainda por pagar, em cêntimos.", 45000),
};
const lines = list("Execução por rubrica.", {
  kind: f(
    "`account` (rubrica aprovada), `fcr` (reforço por repartir), `tagged` (despesas de " +
      "outras rubricas) ou `unplanned` (gasto sem previsão).",
    "account",
  ),
  accountCode: f("Código da rubrica.", "5.1.2"),
  accountName: f("Nome da rubrica.", "Elevadores"),
  approvedCents: execution.approvedCents,
  fcrCents: f("Reforço do fundo comum de reserva nesta linha, em cêntimos.", 0),
  budgetedCents: execution.budgetedCents,
  grossCents: execution.grossCents,
  recoveredCents: execution.recoveredCents,
  actualCents: execution.actualCents,
  varianceCents: execution.varianceCents,
  executionPct: execution.executionPct,
  chargeCount: f("Número de despesas.", 12),
  ambiguous: f("A rubrica existe em mais do que um orçamento do ano.", false),
});
const budgetTitle = f("Título ou notas do orçamento.", "Orçamento ordinário 2026");

export const budgetExecution: Shape = {
  year,
  availableYears: years,
  isCurrentYear: f("O ano ainda não acabou.", true),
  cash,
  openPayableCents: f("Despesas do ano ainda por pagar, em cêntimos.", 45000),
  budgets: list("Orçamentos aprovados do ano.", {
    id,
    year,
    type: budgetType,
    notes: budgetTitle,
    ...execution,
    lines,
  }),
  offBudget: obj("Despesas fora de qualquer orçamento, quando não há orçamento principal.", {
    grossCents: execution.grossCents,
    recoveredCents: execution.recoveredCents,
    actualCents: execution.actualCents,
  }),
};

export const assemblyExecution: Shape = {
  assemblies: list("Assembleias com orçamentos na ordem do dia.", {
    id,
    type: f("`ordinary` (ordinária) ou `extraordinary` (extraordinária).", "ordinary"),
    minutesNumber: f("Número da ata.", "12"),
    scheduledAt: f("Data marcada.", "2026-01-20T19:00:00.000Z"),
    heldAt: f("Data em que aconteceu.", "2026-01-20T19:30:00.000Z"),
    status: f("`scheduled` (marcada), `held` (realizada) ou `cancelled` (cancelada).", "held"),
    budgets: list("Orçamentos levados à assembleia.", {
      id,
      year,
      type: budgetType,
      status: budgetStatus,
      installments,
      approvedAt: f("Data da aprovação.", "2026-01-20T21:00:00.000Z"),
      agendaItem: obj("Ponto da ordem do dia.", {
        sequence: f("Número do ponto.", 2),
        subject: f("Assunto.", "Aprovação do orçamento de 2026"),
        approved: f("Foi aprovado.", true),
      }),
      ...execution,
      quotas: obj("Cobrança das quotas deste orçamento.", {
        issuedCents: f("Emitido, em cêntimos.", 1980000),
        settledCents: f("Recebido, em cêntimos.", 1650000),
        openCents: f("Por receber, em cêntimos.", 330000),
        collectionPct: f("Percentagem recebida.", 83),
        chargeCount: f("Número de quotas emitidas.", 240),
        unitsTotal: f("Frações com quotas.", 20),
        unitsSettled: f("Frações com tudo pago.", 14),
        unitsPending: f("Frações com valores por pagar.", 6),
      }),
    }),
    totals: obj("Soma dos orçamentos da assembleia.", {
      budgetedCents: execution.budgetedCents,
      actualCents: execution.actualCents,
      issuedCents: f("Quotas emitidas, em cêntimos.", 1980000),
      settledCents: f("Quotas recebidas, em cêntimos.", 1650000),
      openCents: f("Quotas por receber, em cêntimos.", 330000),
      ambiguousCount: execution.ambiguousCount,
    }),
  }),
};

export const annualAccounts: Shape = {
  year,
  availableYears: years,
  asOf: f("Data até à qual as contas estão calculadas.", "2025-12-31"),
  isClosed: f("O ano já acabou.", true),
  assemblyDate: f("Data da assembleia que aprecia estas contas, se marcada.", null),
  history: list("Comparação entre anos, só da despesa corrente.", {
    year,
    spentCents: f("Gasto, em cêntimos.", 1600000),
    budgetedCents: f("Previsto, em cêntimos.", 1800000),
    budgetTotalCents: f("Previsto mais fundo comum de reserva, em cêntimos.", 1980000),
  }),
  principal: obj("Orçamento principal do ano; vazio se não houve.", {
    id,
    ...execution,
    fcrBudgetedCents: f("Fundo comum de reserva previsto, em cêntimos.", 180000),
    lines,
  }),
  offBudgetCents: f("Gasto fora de orçamento, quando não há orçamento principal.", 0),
  ambiguousCount: execution.ambiguousCount,
  works: list("Obras: orçamentos suplementares do ano.", {
    id,
    notes: f("Título ou notas da obra.", "Pintura da fachada"),
    approvedCents: execution.approvedCents,
    fcrReinforcementCents: execution.fcrReinforcementCents,
    budgetedCents: execution.budgetedCents,
    actualCents: execution.actualCents,
    issuedCents: f("Quotas emitidas, em cêntimos.", 500000),
    settledCents: f("Quotas recebidas, em cêntimos.", 420000),
  }),
  cash,
  fcr: obj("Fundo comum de reserva no ano.", {
    openingCents: f("No início, em cêntimos.", 290000),
    receivedCents: f("Recebido nas quotas, em cêntimos.", 60000),
    paidCents: f("Gasto, em cêntimos.", 40000),
    transfers: list("Passagens entre o fundo e a conta corrente.", {
      date: f("Data.", "2025-09-10"),
      direction: f("`to_fcr` (para o fundo) ou `to_ordinary` (para a conta corrente).", "to_fcr"),
      amountCents: f("Valor, em cêntimos.", 10000),
      budgetNotes: f("Orçamento reforçado, se algum.", null),
    }),
    closingCents: f("No fim, em cêntimos.", 310000),
  }),
  openPayableCents: f("Despesas por pagar no fim do período, em cêntimos.", 45000),
  debts: obj("Dívida das frações, somada por bloco.", {
    cutoff: f("Data até à qual conta.", "2025-12-31"),
    blocks: list("Um por bloco.", {
      block: f("Bloco ou entrada.", "12"),
      yearCents: f("Dívida do próprio ano, em cêntimos.", 45000),
      previousCents: f("Dívida de anos anteriores, em cêntimos.", 12000),
    }),
  }),
};

export const cashflow: Shape = {
  today: f("Data do cálculo.", "2026-03-15"),
  horizonMonths: f("Número de meses previstos.", 6),
  horizonEnd: f("Último dia previsto.", "2026-08-31"),
  balance: obj("Saldo de hoje.", purse),
  unusedCredits: obj("Créditos das frações ainda por usar; não estão nas previsões.", {
    openCents: f("Valor, em cêntimos.", 3000),
    count: f("Quantos.", 2),
  }),
  rows: list("Uma linha por período.", {
    kind: f("`overdue` (já vencido), `month` (um mês) ou `later` (depois do período).", "month"),
    month: f("Mês; vazio nas linhas `overdue` e `later`.", "2026-04"),
    inCents: f("Entradas previstas, em cêntimos.", 165000),
    outCents: f("Saídas previstas, em cêntimos.", 140000),
    netCents: f("Entradas menos saídas, em cêntimos.", 25000),
    closingOrdinaryCents: f("Conta corrente no fim, em cêntimos.", 865000),
    closingFcrCents: f("Fundo comum de reserva no fim, em cêntimos.", 325000),
    closingCents: f("Total no fim, em cêntimos.", 1190000),
  }),
  recurring: list("Lançamentos recorrentes incluídos na previsão.", {
    id,
    kind: recurring.kind,
    description: recurring.description,
    amountCents: f("Valor de cada vez, em cêntimos.", 9500),
    intervalType,
    nextRunDate: recurring.nextRunDate,
    endDate: recurring.endDate,
    occurrencesInHorizon: f("Vezes que acontece no período previsto.", 6),
  }),
  totals: obj("Totais do período previsto.", {
    inCents: f("Entradas, em cêntimos.", 990000),
    outCents: f("Saídas, em cêntimos.", 840000),
    netCents: f("Entradas menos saídas, em cêntimos.", 150000),
    projectedClosingOrdinaryCents: f("Conta corrente no fim, em cêntimos.", 990000),
    projectedClosingFcrCents: f("Fundo comum de reserva no fim, em cêntimos.", 400000),
    projectedClosingCents: f("Total no fim, em cêntimos.", 1390000),
  }),
};

export const cashMovements: Shape = {
  year,
  availableYears: years,
  opening,
  closing,
  totals: obj("Totais do ano.", {
    ordinaryInCents: f("Entradas na conta corrente, em cêntimos.", 1900000),
    ordinaryOutCents: f("Saídas da conta corrente, em cêntimos.", 1850000),
    fcrInCents: f("Entradas no fundo comum de reserva, em cêntimos.", 200000),
    fcrOutCents: f("Saídas do fundo comum de reserva, em cêntimos.", 100000),
    inCents: f("Entradas, em cêntimos.", 2100000),
    outCents: f("Saídas, em cêntimos.", 1950000),
  }),
  months: list("Um por mês.", {
    month: f("Mês.", "2026-01"),
    ordinaryInCents: f("Entradas na conta corrente, em cêntimos.", 160000),
    ordinaryOutCents: f("Saídas da conta corrente, em cêntimos.", 150000),
    fcrInCents: f("Entradas no fundo comum de reserva, em cêntimos.", 15000),
    fcrOutCents: f("Saídas do fundo comum de reserva, em cêntimos.", 0),
    ordinaryClosingCents: f("Conta corrente no fim do mês, em cêntimos.", 850000),
    fcrClosingCents: f("Fundo comum de reserva no fim do mês, em cêntimos.", 325000),
    totalClosingCents: f("Total no fim do mês, em cêntimos.", 1175000),
    hasMovements: f("Houve movimentos nesse mês.", true),
  }),
  byAccount: list("Soma por rubrica.", {
    code: f("Código da rubrica.", "5.1.2"),
    name: f("Nome da rubrica.", "Elevadores"),
    inCents: f("Entradas, em cêntimos.", 0),
    outCents: f("Saídas, em cêntimos.", 180000),
    count: f("Número de movimentos.", 12),
  }),
};

const bankDescription: Field = {
  text: "Descrição que veio do banco. Nomes e números saem mascarados; ficam as palavras do " +
    "banco e os nomes dos fornecedores.",
  example: "TRF SEPA IMEDIATA DE M***a S***s",
  bank: true,
};
const bankAmount = f("Valor em cêntimos: positivo entrou, negativo saiu.", -53704);
const bankStatus = f(
  "`unreconciled` (por conciliar), `partial` (conciliado em parte), `reconciled` " +
    "(conciliado), `ignored` (posto de parte) ou `reversed` (estornado).",
  "reconciled",
);

export const bankAccount: Shape = {
  id,
  bankName: f("Banco.", "Banco Exemplo"),
  accountName: f("Nome da conta.", "Conta à ordem"),
  accountHolder: hidden("Titular.", "name"),
  iban: hidden("IBAN.", "iban"),
  kind: f("`bank` (conta bancária) ou `cash` (caixa, em dinheiro).", "bank"),
  isQuotaPayment: f("`true` na conta onde se pagam as quotas.", true),
  isActive,
  openingBalance: f("Saldo inicial, em cêntimos.", 1500000),
  openingBalanceOrdinaryCents: f("Parte do saldo inicial da conta corrente, em cêntimos.", 1200000),
  openingBalanceFcrCents: f(
    "Parte do saldo inicial do fundo comum de reserva, em cêntimos.",
    300000,
  ),
  openingBalanceDate: f("Data do saldo inicial.", "2026-01-01"),
  createdAt,
  txCount: f("Número de movimentos.", 412),
  pendingCount: f("Movimentos por conciliar ou conciliados em parte.", 3),
  currentBalanceCents: f("Saldo atual, em cêntimos.", 2829720),
};

export const bankBalances: Shape = {
  ordinaryCents: f("Dinheiro da conta corrente, em cêntimos.", 1199465),
  fcrCents: f("Dinheiro do fundo comum de reserva, em cêntimos.", 1630255),
  totalCents: f("Total, em cêntimos.", 2829720),
};

export const bankSummary: Shape = {
  pendingCount: f("Movimentos por conciliar ou conciliados em parte.", 3),
  txTotalCents: f("Soma de todos os movimentos, em cêntimos.", 1329720),
  activityByMonth: list("Entradas e saídas por mês.", {
    ym: f("Mês.", "2026-03"),
    label: f("Mês por extenso, abreviado.", "Mar"),
    inCents: f("Entradas, em cêntimos.", 410000),
    outCents: f("Saídas, em cêntimos.", 280000),
  }),
};

export const bankTransaction: Shape = {
  id,
  bankAccountId: f("Conta bancária.", "b2Kq09LmTs"),
  transactionDate: f("Data do movimento.", "2026-03-26"),
  valueDate: f("Data valor.", "2026-03-26"),
  amount: bankAmount,
  description: bankDescription,
  balanceAfter: f("Saldo da conta depois do movimento, em cêntimos.", 2829720),
  status: bankStatus,
  notes,
  createdAt,
};

const settledCharge = (text: string) =>
  obj(text, {
    id,
    code: f("Código visível.", "D0045"),
    description: f("Descrição em texto livre.", "Elevadores - 03/2026"),
    chargeType: f("Origem, como em Cobrança ou despesa.", "expense"),
    unitId: f("Fração, quando é de uma só.", null),
    supplierId: f("Fornecedor, numa despesa.", "s8Lw02KdPq"),
    competencePeriod,
  });

export const settlement: Shape = {
  id,
  settlementType: f(
    "`bank_reconciliation` (movimento do banco que pagou uma cobrança ou despesa), " +
      "`charge_offset` (crédito de uma fração usado numa cobrança) ou `bank_deposit_credit` " +
      "(o que sobrou de um pagamento, guardado como crédito da fração).",
    "bank_reconciliation",
  ),
  status: f("`active` ou `reversed` (anulada: não conta).", "active"),
  amount: f("Valor ligado, em cêntimos.", 53704),
  settlementDate: f("Data.", "2026-03-26"),
  unitId: f("Fração, quando a ligação é de uma.", null),
  bankTransactionId: f("Movimento do banco; vazio no uso de um crédito.", "m5Rt71KcWq"),
  debitChargeId: f("Cobrança ou despesa paga.", "c4Rt81MnZs"),
  creditChargeId: f("Crédito usado ou criado; vazio na maioria.", null),
  debitCharge: settledCharge("Resumo da cobrança ou despesa paga."),
  creditCharge: settledCharge("Resumo do crédito."),
  bankTransaction: obj("Resumo do movimento do banco.", {
    id,
    transactionDate: f("Data do movimento.", "2026-03-26"),
    description: bankDescription,
    amount: bankAmount,
    status: bankStatus,
  }),
  reversedAt: f("Quando foi anulada.", null),
  reversalReason: f("Motivo da anulação, em texto livre.", null),
  notes,
  createdAt,
};
