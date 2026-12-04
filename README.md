# SP Parfum — Site (GitHub Pages)

Site estático da SP Parfum, sem build: só HTML, CSS e JavaScript puro.
Os pedidos vão para o WhatsApp **(85) 98639-2217**.

## Como publicar

1. Suba todos os arquivos deste diretório para o repositório no GitHub.
2. Em **Settings → Pages**, escolha **Deploy from a branch**, branch `main`, pasta `/ (root)`.
3. Pronto: o site fica no ar em `https://<seu-usuario>.github.io/<nome-do-repo>/`.
4. Depois disso, é só dar `push` com qualquer mudança que o GitHub Pages atualiza sozinho em alguns minutos.

## Como editar sozinho

### Trocar um preço
Abra `data/products.json`, ache o perfume pelo `"code"` (ex.: `"SP-01"`) e
mude os valores em `"prices"`:

```json
"prices": { "25": 40, "50": 70, "100": 115 }
```

Os números são os preços em reais de 25ml, 50ml e 100ml. Hoje todos os
perfumes custam o mesmo (R$ 40 / R$ 70 / R$ 115), mas cada um pode ter o
seu preço. Salve, faça o push e o site atualiza.

### Adicionar um perfume novo
Copie um bloco inteiro de um perfume em `data/products.json` (do `{` até
o `}`), cole no lugar certo da lista (em ordem de código) e ajuste:

- `"code"`: ex. `"SP-122"` — **sempre no formato SP-NN**
- `"num"`: o número, sem o `SP-` (ex.: `122`)
- `"name"`, `"brand"`, `"aliases"`: nome e marca da inspiração e apelidos
  de busca. Ficam **ocultos no card e no modal**, como no site original,
  mas a busca encontra o perfume por eles (ex.: buscar "Yara" acha os
  SP-119, SP-120 e SP-121). Não mostre esses campos no card.
- `"gender"`: `"Feminino"`, `"Masculino"` ou `"Unissex"`
- `"family"`: a família olfativa (ex.: `"Floral Frutado"`)
- `"desc"`: a descrição entre aspas, ou `null` se não tiver descrição
- `"pyramid"`: as notas separadas por vírgula, em três listas —
  `"topo"`, `"coracao"` e `"fundo"`. Se ainda não souber, use `["A confirmar"]`.
- `"prices"`: os três preços, como acima.

Cuidado com as vírgulas: todos os blocos terminam com vírgula, **menos o
último** da lista. Depois de editar, confira se o arquivo continua válido.

### Trocar ou adicionar a foto de um perfume
Salve a foto como `images/SP-XX.jpg` (ex.: `images/SP-112.jpg`) e, em
`data/products.json`, acrescente ao perfume o campo:

```json
"image": "images/SP-112.jpg"
```

Perfumes sem esse campo continuam com o frasco desenhado. Use fotos
quadradas/verticais em JPG, de preferência até ~150 KB, sem dados de
localização na foto. As fotos ficam na pasta `images/` do repositório.

### Trocar textos (hero, história, rodapé)
- Textos da página inicial (título, subtítulo, faixa de aviso): `index.html`.
- Textos da história da marca: `historia.html`.
- Cores do site (verde, dourado, creme): no começo de `styles.css`,
  nas linhas `--green`, `--gold`, `--cream` e `--beige`.

### Trocar o número do WhatsApp
O número aparece em `app.js` (na linha `WHATSAPP_NUMBER`) e nos links de
`index.html`, `historia.html` e `404.html`. Troque em todos os lugares —
o número é `5585986392217` (55 + DDD 85 + 98639-2217).

## Estrutura dos arquivos

| Arquivo | O que é |
|---|---|
| `index.html` | Página inicial: hero, filtros e catálogo |
| `historia.html` | Página Nossa História |
| `404.html` | Página de erro (rota inexistente) |
| `styles.css` | Toda a aparência do site (cores, fontes, layout) |
| `app.js` | Filtros, modal de detalhes e carrinho |
| `data/products.json` | Os 118 perfumes: código, gênero, família, descrição, pirâmide olfativa e preços |
| `.nojekyll` | Diz ao GitHub Pages para servir os arquivos como estão |

## Sobre os dados
Os 118 perfumes (SP-01 a SP-121, sem SP-05, SP-23 e SP-66, que estão
suspensos) vieram da exportação oficial do catálogo (`Product_export.csv`).
Cada um traz `name` e `brand` da inspiração, ocultos na tela mas buscáveis.
10 perfumes não têm descrição (`"desc": null`); 3 estão com a pirâmide
"A confirmar" (SP-49, SP-96 e SP-98) — nada foi inventado, esses campos
aparecem como estavam. Descrições que eram apenas notas internas sobre o
nome ("nome ambíguo", "não foi possível verificar...") também ficam como
`null`, como no site original.
