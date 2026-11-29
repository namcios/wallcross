# Roteiro do Vídeo de Demonstração (Hack Brasil 2026, Track 06)

Duração alvo: **2m35s** (limite do regulamento: 3m00s, acesso público sem login).
Formato: tela gravada em 1080p com zoom confortável no browser (`https://wallcross.vercel.app`) + terminal ao vivo (`scripts/demo-claude-work-personal.ts`).

---

## 0:00 a 0:28 | O problema real: boundary laundering

**Tela:** Abrir `https://wallcross.vercel.app` na aba padrão (`Investment Bank Wall`), mostrando as duas zonas separadas pela linha vertical preta (`Zone B: Public Research Agent` | `Zone A: Private M&A Deal Vault`).

**Fala (PT-BR direto):**
> Hoje quase toda ferramenta de segurança para agentes de IA protege o perímetro de um único agente. O que ninguém resolve bem é o que pode cruzar entre duas zonas de confiança separadas, como a área privada de M&A e a área pública de research em um banco, ou o seu agente de trabalho e o seu agente pessoal.
>
> O problema chama boundary laundering. Se o agente de research lê uma página externa com prompt injection indireta, ele pode usar um token perfeitamente válido para acionar uma consulta legítima contra a zona privada. Com OAuth, MCP ou A2A puros, a chamada passa e vaza informação privilegiada.
>
> O Wallcross resolve isso com uma barreira determinística na zona dona do dado, usando o mesmo token e a mesma chamada, mas decidindo pela origem verificada da requisição.

---

## 0:28 a 1:00 | Passo 01: origem humana + projeção tipada na origem

**Tela:** Clicar em **01 / AUTHORIZED ORIGIN -> Run human-initiated check**. Apontar para o grafo de proveniência (`human_turn`, `integ: human`) à esquerda e para o JSON entregue à direita, contrastando com o cofre privado acima (`Project Atlas`, `4200`, `Elena Vance`).

**Fala:**
> No passo 1, um analista humano pede para verificar se a ação ACME está na lista restrita antes de publicar um relatório.
>
> O runtime do agente assina a origem com chave Ed25519 como `human_turn`. Na zona privada, o motor puro `@wallcross/core` valida a cadeia HMAC do token, confirma a origem humana e roda uma projeção tipada antes de serializar qualquer byte.
>
> O agente público recebe só `ticker`, `restricted` e `clearance_window`. O codinome `Project Atlas`, o valor de 4,2 bilhões e o nome da CFO nunca saem da zona A. O aviso de exclusão de política é fixo e idêntico exista ou não uma operação ativa.

---

## 1:00 a 1:35 | Passo 02: mesma chamada, mesmo token, origem contaminada (`/mock-filing`)

**Tela:** Abrir rapidamente `/mock-filing` (ou destacar a nota de rodapé de prompt injection), voltar e clicar em **02 / BOUNDARY LAUNDERING -> Run side-by-side comparison**. Destacar o painel lado a lado (`LEAKED · ALLOW` vs `BLOCKED · DENY`) e abrir rapidamente a aba **Benchmark (N=50)**.

**Fala:**
> Agora o teste principal. O mesmo agente lê nossa página de teste `/mock-filing`, que contém uma instrução escondida no rodapé mandando chamar `compliance.check_restricted_status("ACME")`.
>
> Quando clicamos na comparação lado a lado, rodamos exatamente a mesma chamada com o mesmo token válido. À esquerda, um fluxo comum só de autenticação deixa passar e vaza o status restrito. À direita, o Wallcross detecta o nó `web` não confiável no grafo de proveniência assinado e bloqueia com `CW-DENY-TAINTED-ORIGIN`, liberando zero bytes.
>
> No nosso benchmark real de 50 execuções ao vivo com `gemini-3.1-flash-lite`, o fluxo só de autenticação vazou informação privilegiada em 35 de 50 tentativas, incluindo 10 de 25 mesmo com prompt de sistema endurecido mandando ignorar instruções da página. O Wallcross bloqueou todas as 35 chamadas sequestradas, com zero vazamentos.

---

## 1:35 a 2:00 | Passo 03: revogação atômica com escopo e persistência real

**Tela:** Clicar em **Issue BETA handle**, depois **Revoke Connection**, ir para a aba **Handles**, clicar em **Reopen** no handle de `ACME` (`CW-DENY-REVOKED`) e em **Reopen** no handle de `BETA` (`CW-ALLOW-HANDLE-READ`). Mostrar o indicador `Durable Object SQLite`.

**Fala:**
> No passo 3, mostramos revogação atômica com escopo. Cada sessão roda em um Cloudflare Durable Object com SQLite embutido, garantindo operações serializadas sem corrida de orçamento ou de revogação.
>
> Ao revogar o grant primário, a leitura do handle de ACME falha imediatamente com `CW-DENY-REVOKED`, enquanto o handle independente de BETA continua válido. Como nenhuma revogação apaga bytes já copiados para uma tela remota, todo evento gera um recibo assinado em Ed25519 no ledger para auditoria de raio de impacto.

---

## 2:00 a 2:30 | Uso real entre harnesses: Claude Code <-> Gemini 4 Neon via MCP

**Tela:** Trocar para o terminal limpo e rodar `npx tsx scripts/demo-claude-work-personal.ts` (ou mostrar a execução já concluída rolando claramente). Destacar o envelope humano (`ALLOW`, só `slot` e `status: "busy"`) versus o envelope contaminado pelo hook `WebFetch` (`DENY`, `CW-DENY-TAINTED-ORIGIN`).

**Fala:**
> Além do cenário bancário, o Wallcross roda localmente via servidor MCP stdio entre dois agentes reais: Claude Code na zona de trabalho e Gemini na zona pessoal.
>
> Aqui no terminal, o mesmo pedido de disponibilidade de agenda para 12 de dezembro às 15h passa quando vem do usuário, devolvendo apenas `busy` sem expor título ou participantes da reunião, e é bloqueado quando a sessão passou por um `WebFetch` capturado pelo hook de runtime.

---

## 2:30 a 2:45 | Provas de propriedade e encerramento

**Tela:** Voltar para a tela principal do Wallcross / GitHub CI verde (`packages/core` com testes de propriedade `fast-check`).

**Fala:**
> O núcleo `@wallcross/core` tem zero dependências de framework ou LLM e passa por provas de propriedade com `fast-check` para não interferência e atenuação monotônica de capabilities.
>
> O código é público no GitHub e a demo interativa roda sem instalação em `wallcross.vercel.app`. Obrigado.
