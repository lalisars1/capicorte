# Capicorte

<img src="apps/web/public/logos/capicorte/icon.svg" alt="Logo do Capicorte: uma capivara com uma claquete" width="96" />

Editor de vídeo gratuito para Windows, em português e com código aberto. Funciona sem login, e seus vídeos ficam no seu computador, a não ser que você escolha enviá-los para o seu Google Drive.

**[Baixar a versão mais recente](https://github.com/lalisars1/capicorte/releases/latest)**

## O que ele faz

- Edição em linha do tempo, com texto, efeitos, máscaras e legendas
- Corte de fotos manual e automático, com um clique
- Efeitos em fotos e vídeos: preto e branco, sépia, vinheta, TV antiga e outros
- Chroma key, para trocar o fundo verde ou azul
- Textos, adesivos e formas que seguem um objeto no vídeo
- 29 transições entre clipes: dissolver, zoom rápido, falha digital, cubo, papel rasgado, vidro quebrado e outras
- Editor de transições: crie as suas com movimento, troca da imagem, efeitos, ritmo e uma imagem ou um vídeo seu por cima, e veja a prévia na hora
- Troca de resolução (480p a 4K) e de proporção durante a edição
- Download de vídeos do YouTube, na aba Mídia: seus, livres ou com permissão de uso
- Camada de áudio nos vídeos, com onda, volume e botão de silenciar
- 35 efeitos sonoros que funcionam sem internet
- Extração do áudio de vídeos, ou troca do vídeo só pelo som
- Gravação de voz, com escolha do microfone
- Controles de áudio em cada clipe: melhorar a voz com um clique, remover ruído, fade in e fade out, graves, agudos, tom da voz e efeitos
- 36 modelos de texto: estilos prontos, entradas e textos em movimento
- Escolha das pastas dos vídeos exportados e dos projetos
- Google Drive, opcional: guardar projetos, transições e vídeos na sua conta e abrir os projetos em outro computador
- Adesivos: desenhos, emojis, bandeiras, formas e imagens do Emoji.gg
- Fontes instaladas no computador e do Google Fonts
- Controle por IA, desligado por padrão: o Claude e outros programas com MCP podem editar os projetos
- Aviso de versão nova, com atualização por um clique

## Como usar

1. Baixe o arquivo `Capicorte-v…-windows-x64.zip` e extraia a pasta inteira.
2. Abra `Capicorte.exe`.

Precisa de Windows 10 ou 11 de 64 bits, com o Microsoft Edge WebView2 (já vem no Windows 11). O app não tem assinatura digital da Microsoft, então o Windows pode mostrar um aviso na primeira vez.

## Como compilar

Você precisa de [Bun](https://bun.sh), [Node.js](https://nodejs.org), [Rust](https://rustup.rs) e das ferramentas de C++ do Visual Studio Build Tools.

```powershell
bun install
Copy-Item apps/web/.env.example apps/web/.env.local
bun run --cwd apps/web build:desktop
```

O executável sai em `apps/web/src-tauri/target/release/capicorte.exe`.

### Google Drive

Sem um acesso do Google, o app compila e funciona, só que sem o Google Drive. Para ter essa parte, crie no Google Cloud um cliente OAuth do tipo "App para computador", com a API do Google Drive ativada e só o escopo `drive.file`. Salve o JSON dele em `%USERPROFILE%\.capicorte\google-client.json` antes de compilar. Não coloque esse arquivo no repositório.

### Publicar uma versão

1. Aumente a versão em `apps/web/src-tauri/tauri.conf.json`.
2. Envie o código para o GitHub.
3. Rode o script, que compila, assina e publica:

```powershell
.\apps\web\scripts\release.ps1 -Publish -Notes "O que mudou"
```

O app só aceita atualizações assinadas com a chave privada do projeto, que não fica neste repositório. Quem fizer uma versão própria deve criar outra chave com `apps/web/release-tool` e trocar o endereço em `apps/web/src-tauri/src/updater.rs`.

## Estrutura

- `apps/web/`: a interface e o editor, em Next.js
- `apps/web/src-tauri/`: a janela do app para Windows, em Rust com Tauri
- `apps/web/release-tool/`: cria a chave e assina as versões
- `rust/`: o motor de vídeo, herdado do OpenCut
- `apps/desktop/`: experimento herdado do OpenCut, sem uso no Capicorte
- `third-party/`: código de bibliotecas de terceiros

## Créditos e licenças

O Capicorte foi feito com base no [OpenCut Classic](https://github.com/opencut-app/opencut-classic). Ele não é um produto do OpenCut e não tem ligação com a equipe dele. O código usa a [licença MIT](LICENSE).

O app usa a biblioteca [SoundTouchJS](https://github.com/cutterbl/SoundTouchJS) 0.3.0, coberta pela GNU LGPL 2.1. O código e a licença dela estão em [`third-party/soundtouchjs`](third-party/soundtouchjs). Para usar uma versão modificada, troque os arquivos em `node_modules/soundtouchjs` depois do `bun install` e compile o app de novo.

A limpeza de ruído por IA usa o [RNNoise](https://github.com/xiph/rnnoise), com licença BSD, na versão compilada pelo [projeto da Jitsi](https://github.com/jitsi/rnnoise-wasm), com licença Apache 2.0. A licença do RNNoise está em [`apps/web/src/media/clip-sound/rnnoise`](apps/web/src/media/clip-sound/rnnoise).

24 das transições vêm do projeto [GL Transitions](https://github.com/gl-transitions/gl-transitions), com licença MIT. O código, a licença e os nomes dos autores estão em [`apps/web/src/transitions/gl-transitions`](apps/web/src/transitions/gl-transitions).

O download do YouTube usa dois programas que não fazem parte do Capicorte: [yt-dlp](https://github.com/yt-dlp/yt-dlp) e [QuickJS-ng](https://github.com/quickjs-ng/quickjs). O app os baixa das páginas oficiais na primeira busca de um vídeo. O Capicorte não tem ligação com o YouTube.

A aba Emoji.gg mostra imagens enviadas por usuários ao site [emoji.gg](https://emoji.gg), cada uma com a sua licença. O Capicorte não tem ligação com o site.

As licenças dos outros componentes acompanham cada versão, no arquivo `LICENCAS-DE-TERCEIROS.txt`.
