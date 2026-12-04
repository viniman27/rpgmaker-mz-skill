# rpgmaker-mz-skill

Uma skill para agentes e um kit de linha de comando, sem dependências, para desenvolver
jogos no **RPG Maker MZ** com um agente de código (Claude Code e qualquer outro que leia
o formato Agent Skills), ou à mão pelo terminal.

[Read in English](README.md)

O RPG Maker MZ guarda o jogo em arquivos JSON e plugins JavaScript. O motor nunca valida
esse JSON: um comando de evento com a indentação errada, um teleporte para um mapa que
não existe ou um comando de plugin cujo plugin foi renomeado falham em silêncio ou
derrubam o jogo no meio da partida. Este projeto dá ao agente (ou a você) um jeito de
**ler** o projeto de forma compacta, **alterar** do jeito que o editor faria,
**conferir** e **rodar**.

```
$ rmmz validate
ERROR cont-orphan  Map003 event #6 "Console" page 3 @6
      "Text line" (code 401) must directly follow code 101 at the same indent.
ERROR ref-missing  Map006 event #17 "Porta do quarto" page 1 @1
      Refers to Map #22, which does not exist.

$ rmmz playtest --tour
Runner: nwjs. Booted in 838 ms. Ended on Scene_Map (map 21).
  map #001 Sala de controle: ok
  ...
PASS: no errors.
```

A skill e as mensagens da ferramenta estão em inglês; ela funciona normalmente com
projetos e conversas em português.

## O que vem no pacote

| | |
|---|---|
| `skills/rpgmaker-mz/SKILL.md` | A skill: fluxo de trabalho, as armadilhas que importam e quando ler cada referência |
| `skills/rpgmaker-mz/references/` | Dez referências: anatomia do projeto, API de scripts de evento, parâmetros de cada comando de evento, códigos do banco de dados, mapas e tiles, design de mapas, receitas de mapa, desenvolvimento de plugins, playtest, códigos de validação |
| `skills/rpgmaker-mz/scripts/rmmz.mjs` | A CLI `rmmz` (Node.js, sem `npm install`) |
| `tests/` | Testes sobre um projeto sintético (nenhum arquivo do RPG Maker é distribuído) |

## Recursos

**Leitura**
- Decompila qualquer evento de mapa, evento comum ou página de tropa em pseudocódigo
  indexado e indentado, com cada id resolvido para o nome.
- Visão ASCII do mapa com passabilidade (mesmo algoritmo do motor), regiões, eventos e
  posição inicial do jogador.
- Índice de referências cruzadas: onde um switch, variável, item, habilidade, mapa,
  evento comum, comando de plugin ou arquivo de asset é usado, incluindo condições de
  página, traits, efeitos, `\V[n]` em textos e ids literais em comandos Script e
  fórmulas de dano.
- Busca de texto em mensagens, comentários, scripts, nomes e notas.

**Validação** (dezenas de verificações, cada uma com código estável e dica de correção)
- Formato e ids do banco de dados, árvore de mapas, tamanho do array de tiles, posição
  dos eventos.
- Estrutura dos comandos de evento: indentação, terminadores de bloco, linhas de texto
  órfãs, condições/loops/escolhas sem fechamento, labels inexistentes.
- Referências quebradas a qualquer coisa, teleportes para fora do mapa, assets ausentes
  ou com maiúsculas/minúsculas diferentes.
- Comandos de plugin que apontam para plugin ausente ou desligado, comando não declarado
  ou argumentos desconhecidos (lidos do cabeçalho de anotações dos próprios plugins).
- Lints de lógica: páginas autorun que nunca terminam, self switches que nunca são
  ligados, switches lidos e nunca escritos.

**Alteração** (dry-run em tudo; toda gravação tem backup e pode ser desfeita)
- API `EventBuilder`: a lógica do evento é escrita como chamadas aninhadas; indentação,
  terminadores e linhas de continuação são gerados. Funções de "cirurgia" inserem,
  removem e trocam blocos inteiros com segurança.
- Linhas do banco de dados (criar a partir do modelo em branco do editor ou clonar;
  alterar campos com checagem de tipo e de erro de digitação), alocação de
  switches/variáveis que nunca colide, mapas (criar, redimensionar, pintar tiles e
  regiões com formas de autotile), eventos (criar, mover, copiar, apagar).
- Exportar/importar diálogos para revisão ou tradução, com detecção de conflito.
- Os arquivos são gravados no mesmo layout em disco que o editor usa, então os diffs
  ficam mínimos. Verificado byte a byte nos 308 arquivos de dados que vêm com o editor.
- Listas de comandos estruturalmente inválidas são recusadas antes de qualquer gravação.

**Design de mapas**
- Imagens de catálogo numeradas de qualquer tileset, inclusive de um pacote gráfico que
  você registra com um comando, para o agente olhar a arte e saber qual id é o quê.
- Constrói o mapa a partir de uma planta em texto (legenda + linhas): objetos de vários
  tiles, bordas de autotile, sombras de parede, regiões e objetos decorativos animados
  são gerados.
- Renderiza qualquer mapa em PNG sem rodar o jogo; o resultado bate com o desenho de
  tiles do motor (as tabelas de autotile são conferidas contra as do próprio motor).
- `rmmz world build`: várias plantas num plano só, com as portas ligadas em pares, ida e
  volta, e o tile de chegada calculado.
- Iluminação assada: fontes de luz na planta, paredes barram a luz, uma imagem
  multiplicada sobre o mapa por um plugin auxiliar pequeno; força opcional por dia/noite,
  chamas que tremulam e uma luz que o jogador carrega. Halos, luz de janela no chão,
  sombras do sol, feixes de luz sob aberturas, névoa e sombra de copa também são assados.
  Cada luz é declarada no objeto que a emite; luz sem fonte visível é recusada.
- Mapas pintados (parallax mapping): `rmmz map layers` exporta o mapa em imagens de chão e
  sobreposição para pintar por cima e passa a exibir o mapa por elas, com os tiles
  continuando a definir a colisão.
- Objetos assentam no móvel que está embaixo (`"on": true`), alinhados pelos pixels.
- Cômodos e portas como primitivas da planta, eventos interativos simples e flags de
  passabilidade no próprio plano, e um plugin auxiliar opcional de deslocamento em pixels
  (tralha e figuras sentadas fora da grade).
- Checagem de alcance a partir das entradas, cópia de trechos entre mapas, definição de
  passabilidade.

**Visões do projeto inteiro**
- `rmmz world`: o grafo de conexões entre mapas, com mapas inalcançáveis, becos sem
  saída, ligações de mão única e teleportes quebrados.
- `rmmz diff`: diff legível de eventos, linhas do banco, tiles e configurações de mapa
  contra um commit do git ou um backup.
- `rmmz plugin conflicts`: métodos do motor que um plugin substitui depois de outro tê-los alterado.
- `rmmz fix`: corrige os achados que têm uma única resposta certa.
- `rmmz balance`: cada tropa contra o grupo pelas fórmulas de dano do projeto;
  `playtest --battle <tropa> --runs N` mede o mesmo no motor.
- Padrões testados para relógio, agenda de NPCs, inimigos visíveis, estoque e missões
  (`references/systems.md`).
- `rmmz flow`: um evento como diagrama de fluxo (HTML, Mermaid ou roteiro em texto) com
  falas, escolhas, condições, efeitos e finais; `rmmz stages variable <id>`: uma variável
  de missão em todos os eventos que a alteram ou testam.
- Interface: padrões testados para aparência das janelas, HUD, menu principal, título,
  janela de mensagem e telas próprias (`references/interface.md`); `rmmz playtest --ui <pasta>`
  tira uma foto de cada tela padrão.
- `rmmz deploy-check`: sobras, configurações de desenvolvimento, mapas fora da lista e
  problemas de assets antes de publicar. `rmmz notes`: as notetags em uso.
  `rmmz map register`: adota um arquivo de mapa que o editor não lista.
- A gravação é recusada quando o arquivo mudou no disco depois de lido (o editor salvou
  no meio), para nenhum dos lados perder trabalho em silêncio.

**Plugins**
- Gera o esqueleto de um plugin MZ com cabeçalho de anotações correto, leitura de
  parâmetros e registro de comandos.
- Lint: sintaxe, tipos e defaults das anotações, `@command` contra `registerCommand`,
  nome do plugin diferente do arquivo, `@base`/`@orderAfter` contra a ordem real de carga.
- `rmmz plugin check`: roda o código de carga do plugin contra substitutos do motor para
  pegar erro de carga, comando não registrado e nome de parâmetro digitado errado.
- Gerencia o `js/plugins.js`: adicionar, remover, ligar, reordenar, ler parâmetros
  totalmente decodificados (structs e arrays aninhados) e alterá-los.

**Trace e playtest**
- `rmmz trace` simula um evento contra um estado que você descreve (switches, variáveis,
  itens, escolhas) e mostra o que ele diz e altera, inclusive qual página fica ativa
  depois. Não precisa do motor.
- `rmmz playtest --script` roda uma sessão roteirizada no motor real: define estado, fala
  com eventos, responde escolhas, anda e confere switches, variáveis, itens, página
  ativa do evento e o texto exibido. Mostra a transcrição completa.
- Os roteiros também lutam contra uma tropa em batalha automática e salvam/carregam pelo
  código do próprio jogo (em memória, sem tocar nos seus saves).
- `rmmz map check --runtime` pergunta ao jogo rodando quais tiles são passáveis, o que
  cobre plugins de movimento por pixel e mapa de colisão; `rmmz text check` mede cada
  linha de mensagem com a fonte e a janela do próprio jogo.
- `rmmz playtest` sobe o jogo de verdade pelo NW.js que acompanha o RPG Maker MZ, ou por um navegador
  da família Chromium em modo headless, e se conecta pelo protocolo DevTools.
- Inicia novo jogo, pula para um mapa, percorre todos os mapas com capturas de tela,
  roda um evento comum, avança mensagens, avalia expressões dentro do jogo.
- Relata exceções não tratadas, a tela de erro do motor ("Failed to load ..."), erros
  de console e arquivos ausentes.

## Requisitos

- Node.js 18 ou mais novo. O `rmmz playtest` exige Node.js 22+ (WebSocket nativo).
- Para o playtest: uma instalação do RPG Maker MZ (o NW.js dela é localizado sozinho nos
  caminhos usuais da Steam/standalone) **ou** Edge/Chrome/Chromium.
- Um projeto de RPG Maker MZ. Projetos MV são detectados; os comandos de leitura
  funcionam em boa parte, o resto pressupõe MZ.

## Instalação

Como skill do Claude Code, para todos os seus projetos:

```sh
git clone https://github.com/viniman27/rpgmaker-mz-skill
cd rpgmaker-mz-skill
./install.ps1           # Windows PowerShell -> ~/.claude/skills/rpgmaker-mz
./install.sh            # macOS / Linux
```

Para um jogo só, passe a pasta do jogo: `./install.ps1 C:\caminho\MeuJogo` instala em
`MeuJogo\.claude\skills\rpgmaker-mz`. Os instaladores apenas copiam `skills/rpgmaker-mz`;
dá para fazer à mão, inclusive para a pasta de skills de outro agente.

Para usar a CLI sem agente:

```sh
node skills/rpgmaker-mz/scripts/rmmz.mjs help
```

## Primeiros passos

Rode de dentro da pasta do jogo, ou passe `--project <pasta>`.

```sh
rmmz info                         # que projeto é este
rmmz validate                     # o que já está quebrado
rmmz map show 3                   # olhar o mapa 3
rmmz event show 3 6               # ler um evento
rmmz refs switch 12               # quem usa o switch 12
rmmz switch new missao_iniciada   # aloca um switch livre, pelo nome
rmmz db add item name=Hiper-Pocao price=300
rmmz run add-bau.mjs --dry-run    # prévia de um script de edição
rmmz run add-bau.mjs
rmmz trace 3 6 --item 5=1 --times 2   # simula um evento com o item 5 na mochila
rmmz tileset sheet 3 --out arte/     # imagens numeradas do tileset 3
rmmz map build sala.json --render arte/sala.png
rmmz playtest --map 3 --screenshot tela.png
rmmz restore latest               # desfaz a última gravação
```

Um script de edição:

```js
// add-bau.mjs
export default async ({ project, addEvent, cond, ops }) => {
  const aberto = ops.allocate(project, "switch", "bau_ruinas_aberto");
  addEvent(4, {
    name: "Bau", x: 12, y: 7,
    pages: [
      { image: { characterName: "!Chest", characterIndex: 0 },
        list: b => b.se("Chest1").item(7, 3).text("Achou 3 Éteres!").switch(aberto, true).selfSwitch("A", true) },
      { conditions: { selfSwitch: "A" },
        image: { characterName: "!Chest", characterIndex: 0, direction: 8 },
        list: b => b.text("Está vazio.") },
    ],
  });
};
```

Com um agente, é só pedir: "coloca uma porta trancada no mapa 4 que precisa da Chave
Enferrujada", "por que o jogo trava quando entro na caverna?", "escreve um plugin que
mostra a missão atual na tela do mapa". A skill ensina o agente a usar as ferramentas.

## Visão geral dos comandos

```
Leitura   info · validate · map list|show|tile|render|check · tileset list|sheet|chars ·
          event list|show · ce list|show ·
          troop list|show · db list|get · switch|variable list · refs · find · assets ·
          world · diff · plugin list|info|params|lint|conflicts
Alteração switch|variable new|name · db add|set · map new|resize|paint|build|copy|shadows ·
          tileset add|flag ·
          event add|move|copy|delete · text export|import ·
          plugin new|add|remove|enable|disable|move|set · run · fix · restore
Teste     trace · playtest
```

`rmmz help` mostra todas as opções. Todo comando aceita `--json`; os que gravam aceitam
`--dry-run`. As referências em `skills/rpgmaker-mz/references/` documentam os detalhes.

## Segurança

- **O editor sobrescreve edições externas.** O RPG Maker MZ mantém o projeto em memória
  e regrava os arquivos ao salvar. O `rmmz` avisa quando o editor está aberto; feche o
  projeto sem salvar e reabra depois das edições.
- Todo arquivo que o `rmmz` sobrescreve é antes copiado para
  `.rmmz-backups/<data-hora>/` dentro do projeto. `rmmz restore` lista os conjuntos e
  `rmmz restore latest` devolve o mais recente. Coloque `.rmmz-backups/` no `.gitignore`.
- As gravações são atômicas (arquivo temporário e depois renomeia). A ferramenta nunca
  mexe em `js/rmmz_*.js`, `img/`, `audio/` nem nos saves.
- O playtest impede o jogo de gravar saves (um projeto com autosave ligado
  sobrescreveria o seu slot de autosave a cada troca de mapa). `--allow-save` libera.

## Limites

- A construção de mapas trabalha a partir de uma planta e de olhar os renders; não
  modela colisão de plugins de movimento por pixel ou mapa de colisão, e o render
  estático não mostra pictures, iluminação nem camadas desenhadas por plugin (a captura
  do playtest mostra).
- Pacotes gráficos são licença sua. A ferramenta copia as imagens de tileset para o
  projeto que você indicar e para nenhum outro lugar.
- A análise estática enxerga comandos de evento, condições de página, campos do banco e
  ids literais em scripts. O que um plugin faz por dentro fica invisível para ela.
- O playtest não joga batalhas nem julga se um evento é divertido, só se ele roda.
- O Teste de Batalha e o Teste de Evento do editor não são reproduzidos.
- Projetos MV estão fora do escopo além da leitura.

## Desenvolvimento

```sh
npm test
```

Os testes montam um projeto sintético numa pasta temporária; nada do runtime do RPG
Maker é distribuído nem exigido. Para conferir também a tabela de autotiles contra a
tabela de desenho do próprio motor, aponte `RMMZ_CORE` para o `js/rmmz_core.js` de um
projeto.

Os layouts dos comandos de evento ficam numa tabela só (`scripts/lib/commands.mjs`),
lida do `Game_Interpreter` do corescript 1.10.0; o `references/event-commands.md` é
gerado dela com `rmmz doc commands`.

## Trabalhos relacionados

Projetos que exploram o mesmo espaço e valem a visita; nenhum código deles é usado aqui:
[nightquill/rpgmaker-agent-skills](https://github.com/nightquill/rpgmaker-agent-skills),
[Redseb/rpgmaker-mz-mcp](https://github.com/Redseb/rpgmaker-mz-mcp),
[NixonMSilva/mcp-rpg-maker-mz](https://github.com/NixonMSilva/mcp-rpg-maker-mz),
[Moiyri/rpgmaker-skills](https://github.com/Moiyri/rpgmaker-skills).

## Licença

MIT, veja [LICENSE](LICENSE).

RPG Maker é marca de Gotcha Gotcha Games Inc. / KADOKAWA CORPORATION. Este é um projeto
independente, sem vínculo nem endosso delas. Não contém código do motor nem assets do
RPG Maker; você precisa da sua própria cópia licenciada para fazer jogos.
