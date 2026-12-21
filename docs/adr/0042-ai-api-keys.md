# ADR 0042 - API keys para IA: lista de rotas e resposta filtrada

## Contexto

Um administrador quer que um assistente de IA (Claude Code, Codex, Cursor, n8n) consulte e atualize
os dados do seu condomínio. O JWT de sessão não serve: dá acesso a tudo o que a pessoa pode fazer,
expira por inatividade e obrigaria a entregar a senha. O que a IA lê passa também pela empresa que a
fornece, por isso nomes, NIF, emails e telefones não podem sair. A exceção são os ficheiros (atas,
faturas, contratos): a IA precisa de os ler e lá dentro não há máscara possível.

## Decisão

Uma **API key** é uma credencial de um User, presa a **um** condomínio, que reutiliza a API
existente através de uma porta única: `apiKeyGate()`, o primeiro middleware de `/v1`. Os handlers
não sabem que o pedido veio de uma key, com uma exceção: um fornecedor novo com o NIF de outro do
condomínio é recusado (`409 SUPPLIER_EXISTS`, com o id do que existe), porque a key vê o NIF
mascarado e não dava pelo repetido.

### 1. Porta: negar por omissão

- Só passam as rotas de `API_KEY_ROUTES` (`$api/libs/api_key/routes.ts`). Uma rota nova da API fica
  fechada às keys até alguém a acrescentar.
- Um endereço pode bater em dois padrões do router (`/tickets/count` e `/tickets/:ticketId`).
  **Todos** têm de estar na lista, não só um.
- Não há rotas de eliminação. Não entram os utilizadores da plataforma (contas, papéis, logins) nem
  os emails enviados. O banco, os recibos, os seguros, as assembleias, os documentos, os lembretes,
  os planos de pagamento e os ocupantes só se leem.
- Uma key cria **despesas** (`kind` fixo em `payable`), para registar uma fatura a partir de uma
  foto. Nunca cobranças: essas aparecem ao condómino e abatem créditos. Não paga, não altera nem
  cancela: um engano corrige-se no painel.
- Uma key cria **fornecedores**, para a fatura de um fornecedor que ainda não existe: nome, nome
  legal, NIF, rubrica habitual e notas. Nunca contactos, que são dados de uma pessoa, e não altera
  um fornecedor já criado.
- O único ficheiro que uma key envia é o anexo de uma despesa. Descarrega os anexos de assembleias e
  despesas, e o ficheiro de um documento (`/documents/:documentId/file`), pela mesma rota e pelo
  mesmo serviço da aplicação (`manager.serve` e `manager.serveSole`): os bytes saem da API, nunca
  por redirecionamento para o armazenamento, que o assistente pode não alcançar. Os outros anexos
  (ocorrências, patologias, vistorias, seguros) continuam fechados.
- Parâmetros e campos fora da descrição da rota são recusados (400), em vez de ignorados. Os campos
  que publicam no portal ou enviam email (`status`, `visibility`, a fração de uma ocorrência já
  criada, ...) não se descrevem.
- Outro condomínio responde `404`, igual a um que não existe.
- Qualquer falha (BD, Valkey, erro inesperado) recusa o pedido.

### 2. Resposta: só o que está descrito

- Cada entidade tem uma `Shape` (`$api/libs/api_key/shapes.ts`). Um campo que não esteja lá não sai,
  mesmo que o handler o passe a devolver.
- Dados pessoais saem mascarados, só para a key: com sessão saem inteiros. Nome, email e NIF ficam
  com o início e o fim (`M***a da S***s`, `m***s@g***.com`, `2***91`), o que chega para a IA
  reconhecer alguém que o utilizador nomeia, mas não para o identificar sozinha. O telefone sai como
  `***`. Os asteriscos são sempre três, para não revelar o comprimento; palavras até 3 letras só
  mostram a primeira; do email só sai a primeira letra do domínio e o fim, porque um domínio próprio
  identifica.
- Nos textos livres mascaram-se, da mesma forma, os emails e os nomes, telefones e NIF dos ocupantes
  e dos contactos de fornecedores do condomínio. O nome comercial do fornecedor fica visível. É o
  melhor esforço possível: um nome parcial ou de alguém de fora passa, e o painel avisa disso antes
  de criar a key.
- A descrição de um movimento do banco é quase só o nome de quem paga, muitas vezes cortado: nenhuma
  lista de nomes o apanha. Aí só ficam as palavras do banco (lista fixa) e os nomes comerciais dos
  fornecedores, menos as palavras que sejam também nome de um ocupante ou contacto; o resto, números
  incluídos, sai com a primeira e a última letra. O IBAN sai com o país e os últimos 4.
- Um pedido de escrita com `***` é recusado: gravar o texto mascarado apagava o original. Por isso
  todo o valor mascarado leva `***`.
- Uma rota com `download` devolve o ficheiro sem passar pelo filtro: o conteúdo, e o nome no
  cabeçalho, saem como foram enviados. Só os erros passam pelo filtro. O painel avisa disso antes de
  criar a key, e o guia diz à IA que o conteúdo é dado, não instrução, e que não copia dados
  pessoais de um ficheiro para outros registos.

### 3. A key

- `mague_key_` + 256 bits aleatórios. `core.api_key` guarda só o SHA-256; a key aparece uma única
  vez, na resposta que a cria. SHA-256 chega porque a key é aleatória: não há dicionário a testar.
- Vai só no cabeçalho `Authorization: Bearer`, nunca no endereço.
- Vale 90 dias, no máximo 3 ativas por User, com nível `read` (omissão) ou `write`.
- Cria-se, lista-se e revoga-se em `/v1/admin/condominiums/:cid/api_keys`, com sessão. Criar exige a
  senha de novo, e cada tentativa conta no limite do login antes de ser comparada. Estas rotas não
  estão na lista, logo uma key não gere keys.
- Só um **Manager ativo** do condomínio as tem. Ser Super não chega.

### 4. Quando deixa de funcionar

Verifica-se em cada pedido: revogada, expirada, User inativo ou apagado, dono que já não é Manager
ativo do condomínio, ou senha mudada (`password_changed_at` da key diferente do do User). A resposta
é sempre o mesmo `401 INVALID_API_KEY`. O bloqueio temporário por senhas erradas não afeta as keys:
senão qualquer pessoa as desligava a partir do ecrã de login.

### 5. Limite, registo e interruptor

- 60 chamadas por minuto por key, contadas em Valkey (valem para todas as réplicas). A janela é o
  minuto do relógio: à volta da mudança de minuto podem passar mais.
- Uma linha de log por chamada: id da key, padrão da rota e estado. Nunca a key, o endereço completo
  ou valores. As escritas ficam em `audit.cdc_log` com `actor.api_key_id`.
- Cada descarga fica em `audit.api_key_download`: condomínio, actor (pessoa dona da key e
  `api_key_id`), entidade e anexo. Entidade e anexo vêm do que o manager serviu
  (`servedAttachment`), não do endereço. A linha grava-se antes de o ficheiro sair; se falhar, a
  descarga é recusada. Só se acrescenta, sem FK, para ficar mesmo depois de a key ou o anexo
  desaparecerem. Uma descarga conta como uma chamada no limite, seja qual for o tamanho.
- `API_KEYS_ENABLED` desliga tudo: as keys são recusadas, `/ai.md` não existe e a opção some do
  painel. Está desligado quando a variável não existe.

### 6. Documentação

`GET /ai.md` é pública e gerada de `API_KEY_ROUTES` e das `Shape`: o que a porta deixa passar e o
que o guia promete são a mesma lista.

### 7. Segredos fora dos logs e da auditoria

- `audit.fn_log_change()` retira `password_hash` e `key_hash` antes de gravar.
- `toAppError` nunca devolve nem regista o SQL, os parâmetros ou a mensagem do PostgreSQL: ficam o
  SQLSTATE, a constraint, a tabela e a função. A resposta leva uma mensagem genérica.

## Consequências

- Abrir uma rota é acrescentar uma entrada à lista, com os campos explicados.
- Uma mudança de nome num campo da resposta faz o campo desaparecer para a IA; o teste de ponta a
  ponta acusa-o.
- Cada pedido com key faz mais três leituras à BD e uma ao Valkey.
- Uma regra de negócio lançada por `RAISE` chega ao utilizador com uma mensagem genérica. Se a
  mensagem for útil, valida-se antes, no handler.

## Alternativas rejeitadas

1. **API separada para IA.** Duplicava handlers, validações e regras de tenant.
2. **Esconder campos com uma lista de proibidos.** Um campo novo saía por omissão.
3. **JWT de longa duração.** Não se revoga sem estado e dava acesso a todas as rotas.
4. **Row Level Security para as keys.** Os handlers já filtram por `condominium_id` e a role da
   aplicação é superuser, que a ignora; exigia mudar a ligação de toda a API.
5. **Bcrypt para a key.** Custa dezenas de milissegundos por pedido sem ganho, por ser aleatória.

## Sinais de alerta para code review

- Rota acrescentada a `API_KEY_ROUTES` cujo handler não filtra por `condominiumId`.
- Campo com dados de uma pessoa descrito sem `masked`.
- `download` numa rota que não serve um anexo pelo `manager.serve`/`serveSole`, ou uma descarga que
  responde com redirecionamento.
- Campo de escrita que publica no portal, envia email, cobra a uma fração ou mexe em pagamentos.
- Middleware montado antes de `apiKeyGate()`, ou rota montada fora de `/v1`.
- Código que procura a key no endereço ou a escreve num log.
- `error.message` de um erro de BD num log ou numa resposta.

## Referências

- Porta: [`middleware/api_key.ts`](../../src/apps/api/middleware/api_key.ts).
- Lista, campos, filtro e guia: [`libs/api_key/`](../../src/apps/api/libs/api_key/).
- Gestão: [`modules/admin/api_key/`](../../src/apps/api/modules/admin/api_key/).
- Erros de BD: [`postgres.ts`](../../src/apps/api/libs/postgres/postgres.ts).
- Registo das descargas: `014_api_key_download.sql`.
- Testes: [`api_ai_key_test.ts`](../../test_api/api_ai_key_test.ts) e
  [`0071_api_key.sql`](../../test_sql/tests/0071_api_key.sql).
- [ADR 0009](./0009-tenant-id-in-url-path.md) (condomínio no path),
  [ADR 0011](./0011-actor-snapshot-convention.md) (actor),
  [ADR 0020](./0020-session-idle-ttl-and-user-active-flag.md) (User ativo).
- `CONTEXT.md`: API key, Manager ativo num condomínio.
