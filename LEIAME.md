# Monitor Paulistão 2027

Painel com uma coluna por clube da Série A1: posts recentes do Instagram (imagem e legenda) e notícias de hoje e de ontem.

## Como funciona

```
GitHub Actions (a cada 15 min)
  └─ scripts/coletar.mjs
       ├─ Instagram: API oficial da Meta (Business Discovery), 16 perfis
       └─ Notícias: RSS de busca do Google Notícias, 2 buscas por clube
  └─ grava dados/monitor.json no repositório
Netlify publica o repositório
  └─ index.html lê dados/monitor.json e recarrega a cada 5 min
```

| Arquivo | Para que serve |
|---|---|
| `index.html` | O painel (mesmo visual do Dashboard de redes) |
| `clubes.json` | Lista dos 16 clubes: nome, @ do Instagram, pote, G7 e as buscas de notícias |
| `scripts/coletar.mjs` | O coletor (Node 20, sem dependências) |
| `.github/workflows/coletar.yml` | O agendamento a cada 15 minutos |
| `escudos/` | Escudos dos clubes, um PNG por sigla (da Central de Marcas) |
| `dados/monitor.json` | Gerado pelo coletor; não editar à mão |
| `dados/cache-links.json` | Endereço real e foto de cada notícia já resolvida (evita repetir o trabalho) |

O token da Meta fica guardado só nos Secrets do GitHub. Ele nunca vai para a página nem para o arquivo de dados.

---

## Passo 1 — Preparar o acesso à API do Instagram (feito por quem administra as contas da FPF)

A API lê perfis de outras contas a partir de uma conta profissional própria. Usem uma conta da FPF (por exemplo, a do Paulistão).

1. **Conta profissional vinculada a uma Página do Facebook.** No app do Instagram da conta escolhida: Configurações › Tipo de conta › conta Empresa (ou Criador). Depois vincule a conta a uma Página do Facebook da FPF.
2. **Criar o app na Meta.** Em developers.facebook.com › Meus apps › Criar app, escolha o tipo **Empresa** e adicione o produto **Instagram** (opção "API com login do Facebook").
3. **Gerar o token.** Há dois caminhos:
   - **Recomendado (não expira):** no Gerenciador de Negócios da FPF, em Configurações do negócio › Usuários do sistema, crie um usuário do sistema, dê a ele acesso ao app e à Página e gere um token com as permissões `instagram_basic`, `pages_show_list`, `pages_read_engagement` e `business_management`.
   - **Para testar rápido (vale 60 dias):** no Explorador da Graph API, gere um token de usuário com essas mesmas permissões e troque por um token de longa duração.
4. **Descobrir o ID da conta do Instagram.** No Explorador da Graph API, com o token, rode:
   `GET /me/accounts?fields=name,instagram_business_account`
   O número em `instagram_business_account.id` é o **IG_USER_ID**.

Com o app em modo de desenvolvimento e o token gerado por alguém com função no app, em geral não é preciso passar pela revisão da Meta para uso interno como este. Se a Meta pedir revisão, o recurso a solicitar é o de leitura de perfis de outras contas profissionais (Business Discovery).

## Passo 2 — Subir no GitHub

1. Crie um repositório (pode ser privado) e envie todos os arquivos desta pasta, incluindo a pasta `.github`.
2. Em **Settings › Secrets and variables › Actions › New repository secret**, crie:
   - `IG_USER_ID`: o número do passo 1.4
   - `IG_ACCESS_TOKEN`: o token do passo 1.3
3. Em **Actions › Coletar monitor › Run workflow**, rode a primeira coleta. O log mostra, clube a clube, quantos posts e notícias vieram e qualquer erro.

Sem os Secrets, o coletor busca só as notícias, e as colunas mostram "Instagram aguardando token".

## Passo 3 — Publicar no Netlify

Conecte o repositório no Netlify do mesmo jeito que o Dashboard de redes: sem comando de build e com a pasta raiz como diretório de publicação. Cada coleta gera um commit, e o Netlify republica sozinho.

---

## Ajustes comuns

- **Escudos:** os 16 escudos já vêm na pasta `escudos/`, tirados da Central de Marcas. Para trocar um, substitua o arquivo mantendo o nome da sigla (`PAL.png`, `COR.png`…).
- **Filtros de cada coluna:** o ícone do Instagram e o de notícias ligam e desligam cada tipo de conteúdo. Pelo menos um fica sempre ligado.
- **Trocar um @ ou nome de clube:** edite `clubes.json`. Exemplos já corrigidos: `furianovorizontino` (Furia Novorizontino) e `ferroviariasaf`.
- **Notícias de outro clube aparecendo:** refine as buscas do clube em `clubes.json`. Valem os operadores do Google Notícias: aspas para a frase exata, `OR`, `site:` e `-palavra` para excluir.
- **Janela das notícias:** o campo `janela` de cada clube define até onde a busca volta. Está em `2d` para o G4, Bragantino e Mirassol e em `7d` para os demais, que estão sem jogos. Na página, o filtro "Hoje e ontem" é o padrão; "7 dias" mostra o resto.
- **Frequência:** altere o `cron` em `.github/workflows/coletar.yml`. São 16 consultas à API a cada execução, bem abaixo do limite da Meta.

## Fotos das notícias

O RSS do Google Notícias não traz imagem. Para cada notícia nova, o coletor descobre o endereço real da matéria e lê a imagem de destaque que o site informa. Cada link é resolvido uma vez só e guardado em `dados/cache-links.json`. Se o Google mudar o formato dos links, as notícias continuam chegando, só que sem foto. O log mostra quantas notícias vieram com foto em cada clube.

## Teste: posts do Instagram via Google Notícias

Enquanto a API não está pronta, o coletor faz uma busca extra por posts do Instagram que o Google Notícias indexou. Esses itens aparecem no filtro do Instagram com borda tracejada e a etiqueta "via Google Notícias · teste". O Google indexa só alguns posts, com atraso e legenda cortada, e o item pode não ser do perfil oficial. Para desligar o teste, troque `TESTE_INSTAGRAM_GOOGLE` para `false` em `scripts/coletar.mjs`.

## Limitações conhecidas

- Só funcionam perfis **profissionais** (Empresa ou Criador) e públicos. Se um clube aparecer com erro, confira se o @ está certo e se a conta é profissional.
- Em Reels com música licenciada, ou com download desativado pelo clube, a Meta não envia o vídeo. O painel mostra a capa do vídeo e o link para o post.
- Os links das imagens do Instagram expiram depois de algum tempo. Como a coleta roda a cada 15 minutos, o painel sempre recebe links novos.
- O RSS de busca do Google Notícias não é documentado oficialmente e pode mudar de formato. Se as notícias pararem de chegar, o log do GitHub Actions mostra o erro.
- O conteúdo exibido é público e institucional dos clubes, para monitoramento interno. Republicar imagens ou textos em canais da FPF exige autorização de cada clube e de cada veículo.
