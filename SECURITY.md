# Política de segurança — SP Parfum

## O que este site (não) faz

- **Login e cadastro (Firebase).** Quem quiser pode criar uma conta com
  Google ou com e-mail e senha. As senhas são tratadas **só pelo
  Firebase Auth** — o site nunca as pede fora da tela de login, nunca
  as guarda e nunca as escreve no Firestore nem no localStorage.
  A recuperação de senha é feita pelo e-mail que o próprio Firebase
  envia (link de redefinição).
- **Dados do perfil.** Nome, WhatsApp, endereço de entrega e e-mail ficam
  no Firestore, na coleção `users`, no documento do próprio usuário
  (`users/{uid}`). As regras em `firestore.rules` permitem que cada
  pessoa leia e escreva **só o próprio documento** — nenhum outro acesso
  é permitido. Esses dados só saem do site dentro da mensagem do pedido
  no WhatsApp, com o consentimento de quem finaliza o pedido.
- **Carrinho sem dados pessoais.** O carrinho fica salvo só no navegador
  de quem visita o site (localStorage) e contém apenas código do perfume,
  tamanho e quantidade — nada que identifique a pessoa.
- **Pedido só pelo WhatsApp.** Ao finalizar, o site abre o WhatsApp com a
  lista do pedido. Pagamento e entrega são combinados por lá, fora do site.
- **Dependências.** Só HTML, CSS e JavaScript, sem build. O único recurso
  externo além das fontes do Google Fonts é o SDK do Firebase, carregado
  do `gstatic.com` e limitado pela CSP a esse domínio.
- **Sem segredos no repositório.** Não há tokens, senhas, chaves de API
  de servidor ou arquivos `.env` neste projeto. A configuração em
  `firebase-config.js` é a chave pública do app web — ela só identifica
  o projeto e não dá acesso aos dados. O único contato publicado é o
  WhatsApp comercial (85) 98639-2217, que já é público.
- As páginas usam `Content-Security-Policy` e `Referrer-Policy` restritivas,
  e todos os links externos abrem com `rel="noopener noreferrer"`.

## Reportar um problema

Encontrou alguma falha de segurança ou algo estranho no site? Avise pelo
WhatsApp comercial: **(85) 98639-2217**.
