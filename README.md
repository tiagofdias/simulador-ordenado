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
2. Retira as campanhas terminadas e deteta as novas
3. Lê o prémio, o ordenado mínimo e as comissões, calcula o lucro e põe a campanha no ranking
4. Consulta a taxa dos Certificados de Aforro no IGCP
5. Se houver alterações, atualiza o ficheiro `data/banks.json` e faz commit automático
6. O GitHub Pages republica automaticamente

### Campanhas novas

Uma campanha nova entra sozinha no ranking quando a página indica com clareza o prémio, o ordenado mínimo, a comissão e a fidelização. Se faltar um destes dados, ou se houver valores contraditórios, aparece em "Campanhas novas com condições por confirmar", com ligação para o banco.

Quando o banco oferece dinheiro ou pontos à escolha, conta o dinheiro. Se a página não referir IRS, o cartão da oferta diz isso mesmo. Nas campanhas que devolvem parte das compras, o lucro depende do valor de compras escolhido no simulador.

Para corrigir ou acrescentar uma campanha à mão, edita [`data/banks.json`](data/banks.json). As entradas automáticas têm `"auto": true`; retira esse campo para o atualizador não as alterar.

Quando um banco bloqueia o acesso, o site indica que não foi possível consultá-lo. Os visitantes podem avisar de uma campanha em falta através de uma issue no GitHub.

Tudo corre em serviços gratuitos: GitHub Actions e GitHub Pages.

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
│   ├── conditions.js             # Leitura das condições e entrada no ranking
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
