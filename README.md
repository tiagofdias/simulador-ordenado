# Simulador de Domiciliação de Ordenado

##  Funcionalidades

- Cálculo personalizado com base no teu ordenado, idade e saldo
- Comparação com Certificados de Aforro
- Partilha de link com os teus dados
- **Atualização automática diária** via GitHub Actions

## 🔄 Atualização Automática

Os dados dos bancos e da taxa dos Certificados de Aforro são atualizados automaticamente todos os dias às 9:00 (hora de Portugal) via [GitHub Actions](.github/workflows/update-data.yml).

O script de atualização:
1. Procura páginas de domiciliação de ordenado no site de cada banco, incluindo páginas novas
2. Retira as campanhas terminadas e deteta as novas (prémio e prazo de adesão)
3. Consulta a taxa dos Certificados de Aforro no IGCP
4. Se houver alterações, atualiza o ficheiro `data/banks.json` e faz commit automático
5. O GitHub Pages republica automaticamente

### Campanhas novas

Uma campanha nova aparece no site em "Campanhas novas, ainda fora do ranking", com ligação para o banco.

Para que entre sozinha no ranking, cria o secret `ANTHROPIC_API_KEY` em **Settings** → **Secrets and variables** → **Actions**. O script lê então as condições com a Claude API e só as publica se o prémio, o salário mínimo e a comissão aparecerem em citações literais da página do banco. As restantes (por exemplo, cashback em compras) ficam na lista à parte. Cada campanha só é lida uma vez.

Quando um banco bloqueia o acesso, o site indica que não foi possível consultá-lo.

`node updater/update.js --dry-run` mostra o que seria encontrado, sem gravar nada.

### Executar manualmente

Podes também executar a atualização manualmente:

```bash
# Instalar dependências
npm install

# Executar atualização
npm run update
```

Ou diretamente no GitHub: **Actions** → **🔄 Atualizar dados dos bancos** → **Run workflow**

## 🚀 Deploy

O site está publicado no GitHub Pages e é atualizado automaticamente em cada push para `main`.

### Setup inicial

1. Cria um repositório no GitHub
2. Faz push deste projeto
3. Vai a **Settings** → **Pages** → **Source**: seleciona **GitHub Actions**
4. O site será publicado automaticamente

## 📁 Estrutura

```
├── index.html                    # Interface principal
├── data/
│   └── banks.json                # Dados dos bancos (atualizado automaticamente)
├── updater/
│   ├── update.js                 # Script de atualização automática
│   ├── campaigns.js              # Deteção de campanhas
│   ├── extract.js                # Leitura das condições (Claude API)
│   ├── config.json               # Configuração das fontes
│   └── logs/                     # Logs de execução
├── .github/
│   └── workflows/
│       ├── update-data.yml       # Atualização diária
│       └── deploy-pages.yml      # Deploy GitHub Pages
├── package.json
└── README.md
```

## 📝 Editar dados manualmente

Se precisares de atualizar os dados manualmente (ex: nova campanha), edita o ficheiro [`data/banks.json`](data/banks.json) e faz commit. O site será atualizado automaticamente.

## ⚠️ Aviso Legal

Este simulador não constitui aconselhamento financeiro. Os valores são estimativas baseadas nas condições públicas de cada banco. Confirma sempre as condições oficiais antes de aderires.
