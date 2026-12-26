import test from 'node:test';
import assert from 'node:assert/strict';
import { readConditions, applyOffer, rankCampaigns } from '../updater/conditions.js';

// Frases copiadas das páginas dos bancos em 26/12/2026
const SANTANDER = `Domiciliar Ordenado: ganhe 1.000€ em pontos . Para ordenados a partir de 1.200€ líquidos. Fidelização de 25 meses, sujeito a penalização. Até 30/12. Para novos clientes.
 Ordenados líquidos superiores a 1.200€ Ganhe 1.000€ em pontos Santander Rewards (750€ em pontos ao domiciliar o seu ordenado + 250€ em pontos por ativar um débito direto), ou Receba 500€ na conta ao domiciliar o seu ordenado. Ordenados inferiores a 1.200€ Receba 100€ na conta ao domiciliar o seu ordenado. E todos os ordenados contam! Numa conta conjunta, os ordenados domiciliados somam e, se totalizarem pelo menos 1.200€ líquidos, beneficiam da campanha.
 Conta Santander Mais Após 6 meses: 7,90€ por mês de comissão de manutenção de conta pacote. 0€ de comissão de manutenção de conta pacote nos primeiros 6 meses ao abrir conta online(1) . Conta Jovem A partir dos 27 anos a tua comissão é de 2,00€ por mês + Imposto do Selo.
 use o código promocional NATAL30 para receber 30€ (Conta Jovem) ou NATAL50 para receber 50€ (Conta Santander Mais) na sua conta. ganhe: • 30 pontos por mês para ordenados desde 850€ até 1.249,99€
 Clientes que abram conta e domiciliem ordenados líquidos iguais ou superiores a 1.200€ podem escolher entre: A) receber 500€ na conta ou B) ganhar 1.000€ em pontos Santander Rewards (equivalente 100.000 pontos). Clientes que abram conta e domiciliem ordenados líquidos superiores a 850€ e inferiores a 1.200€ podem receber 100€ na conta.`;
const BPI = `Receba 20% do 1º ordenado líquido domiciliado (≥ 900€), em Cartão Continente, com limite de 500€. Campanha válida de 1 de fevereiro e 31 de maio de 2026. . Receba 300€ em Cartão Continente com domiciliação automática do seu ordenado (1º ordenado ≥ 900€) num Plano BPI (abertura mín. 25€ e comissão de manutenção de conta pacote desde 4,99€/mês+IS) e adesão à BPI App. Domiciliação por 24 meses ou débito do valor recebido. Campanha válida até 31/12/26. Exclusivo novos Clientes ≥ 18 anos. Esqueça a papelada e receba 50€ Campanha válida até 31/12/26 para novos Clientes ≥ 18 anos na abertura de um Plano BPI. Para receber os 300€ em Cartão Continente, o que é considerado ordenado?`;
const ABANCA = `Receba 400€ na sua conta após a 1.ª transferência elegível para ordenados iguais ou superiores a 1.000€, ou 250€ para valores entre 850€ e 999€. Campanha até 31.01.2027 | Conta Pacote New Life (abertura mín. 50€ online / 250€ agência) | Permanência 24 meses | Manutenção: 0€ no 1.º ano; 3€/mês + IS (4%) após o 1.º ano com domiciliação (6€/mês + IS (4%) sem). Ser novo cliente e ter mais de 18 anos. Sabia que pode receber 40€ por cada amigo que convide a domiciliar ordenado de pelo menos 850€?`;
const BCP = `Campanha exclusiva a novos Clientes. Receba o 1.º ordenado/reforma até 05/02/2027 de valor igual ou superior a 1.000€. Fidelização de 24 meses. siga os passos para inserir o número de cliente da App O Meu Pingo Doce e receber 50€ em saldo . Receba todos os meses o ordenado/reforma igual ou superior a 1.000€ para receber 15% do valor das compras mensais , feitas no Pingo Doce com qualquer cartão Millennium, com o máximo de 50€/mês, durante 12 meses, em saldo na App O Meu Pingo Doce. No total, pode receber até 650€! Comissão de manutenção de conta anual de 64,92€, cobrada mensal e postecipadamente pelo valor de 5,41€ (inclui I.S.). Abertura de conta com montante mínimo de 250€.`;

test('Santander: prefere o prémio em dinheiro e lê os dois escalões', () => {
  const o = readConditions(SANTANDER).offer;
  assert.equal(o.form, 'dinheiro');
  assert.deepEqual(o.tiers, [{ minSalary: 1200, amount: 500 }, { minSalary: 850, amount: 100 }]);
  assert.deepEqual([o.monthlyFee, o.freeMonths, o.loyaltyMonths], [7.9, 6, 25]);
});
test('BPI: lê o cartão de 300 € e ignora a oferta antiga e o bónus de abertura', () => {
  const o = readConditions(BPI).offer;
  assert.deepEqual([o.form, o.rewardLabel], ['cartao', 'Cartão Continente']);
  assert.deepEqual(o.tiers, [{ minSalary: 900, amount: 300 }]);
  assert.deepEqual([o.monthlyFee, o.freeMonths, o.loyaltyMonths], [5.19, 0, 24]);
});
test('ABANCA: dá o mesmo que os dados introduzidos à mão', () => {
  const o = readConditions(ABANCA).offer;
  assert.deepEqual(o.tiers, [{ minSalary: 1000, amount: 400 }, { minSalary: 850, amount: 250 }]);
  assert.deepEqual([o.monthlyFee, o.freeMonths], [3.12, 12]);
});
test('BCP: lê o cashback, o saldo inicial e a comissão anual', () => {
  const o = readConditions(BCP).offer;
  assert.deepEqual(o.cashback, { initial: 50, rate: 0.15, monthlyCap: 50, months: 12 });
  assert.equal(o.tiers[0].minSalary, 1000);
  assert.equal(o.monthlyFee, 5.41);
});
test('não adivinha quando faltam dados ou há prémios contraditórios', () => {
  assert.equal(readConditions('Receba 300€ na conta para ordenados iguais ou superiores a 900€. Fidelização de 24 meses.').offer, null);
  assert.equal(readConditions('Receba 300€ na conta. Comissão de manutenção de 5€/mês. Fidelização de 24 meses.').offer, null);
  assert.equal(readConditions('Receba 300€ na conta para ordenados iguais ou superiores a 900€. Receba 200€ na conta para ordenados iguais ou superiores a 900€. Comissão de manutenção de 5€/mês. Fidelização de 24 meses.').offer, null);
});
test('deteta quando o prémio está sujeito a IRS', () => {
  const t = 'Receba 300€ na conta para ordenados iguais ou superiores a 1.500€, valor sujeito a IRS. Comissão de manutenção de 5€/mês. Fidelização de 12 meses.';
  assert.equal(readConditions(t).offer.taxed, true);
  assert.equal(readConditions(SANTANDER).offer.taxed, false);
});

const campaign = { bankId: 'santander', bankName: 'Santander', url: 'https://s.pt/a', endDate: '2026-12-30', title: 'x' };
test('substitui a campanha expirada, sem apagar uma oferta ativa, e não duplica', () => {
  const offer = readConditions(SANTANDER).offer;
  const banks = [{ id: 'santander', name: 'Santander', status: 'expired' }];
  applyOffer(banks, campaign, offer);
  applyOffer(banks, campaign, offer);
  assert.equal(banks.length, 1);
  assert.deepEqual([banks[0].status, banks[0].minSalary, banks[0].expiryDate], ['active', 850, '2026-12-30']);
  applyOffer(banks, { ...campaign, url: 'https://s.pt/b', endDate: '2027-02-28' }, offer);
  assert.deepEqual(banks.map(b => b.id), ['santander', 'santander-campanha']);
});
test('acrescenta um banco que ainda não estava no simulador', () => {
  const banks = [];
  applyOffer(banks, campaign, readConditions(SANTANDER).offer);
  assert.equal(banks[0].name, 'Santander');
});

const today = '2026-12-26';
const withText = (c, text) => ({ ...c, text });
test('rankCampaigns: põe no ranking o que se lê e deixa o resto na lista', () => {
  const banks = [{ id: 'santander', name: 'Santander', status: 'expired' }];
  const unread = { ...campaign, bankId: 'x', bankName: 'X', url: 'https://x.pt/a', amounts: [100] };
  const { pending, changes } = rankCampaigns(banks, [withText({ ...campaign, amounts: [500] }, SANTANDER), withText(unread, 'nada')], new Set(), today);
  assert.equal(banks[0].status, 'active');
  assert.deepEqual(pending.map(c => c.bankId), ['x']);
  assert.equal('text' in pending[0], false);
  assert.equal(changes.length, 1);
});
test('rankCampaigns: não repete nada no dia seguinte e respeita entradas manuais', () => {
  const banks = [];
  const c = withText({ ...campaign, amounts: [500] }, SANTANDER);
  rankCampaigns(banks, [c], new Set([c.url]), today);
  const before = JSON.stringify(banks);
  assert.deepEqual(rankCampaigns(banks, [c], new Set([c.url]), today).changes, []);
  assert.equal(JSON.stringify(banks), before);

  const manual = [{ id: 'santander', status: 'active', expiryDate: '2026-12-30', calcParams: { type: 'fixed_tiered', tiers: [{ minSalary: 1200, amount: 500 }] } }];
  rankCampaigns(manual, [c], new Set([c.url]), today);
  assert.equal(manual.length, 1);
  assert.equal(manual[0].auto, undefined);
});
test('rankCampaigns: a mesma campanha em duas páginas conta uma vez', () => {
  const banks = [];
  const c = withText({ ...campaign, amounts: [500] }, SANTANDER);
  rankCampaigns(banks, [c, { ...c, url: 'https://s.pt/b' }], new Set(), today);
  assert.equal(banks.length, 1);
});
test('rankCampaigns: retira a oferta quando a página abre e já não a mostra, mas não quando falha', () => {
  const banks = [];
  const c = withText({ ...campaign, amounts: [500] }, SANTANDER);
  rankCampaigns(banks, [c], new Set(), today);
  rankCampaigns(banks, [], new Set(), today);
  assert.equal(banks[0].status, 'active');
  rankCampaigns(banks, [], new Set([c.url]), today);
  assert.equal(banks[0].status, 'expired');
});
test('distingue campanhas para quem já é cliente', () => {
  const banks = [];
  const offer = readConditions(BCP).offer;
  applyOffer(banks, { ...campaign, title: 'Campanha para novos clientes da casa' }, offer);
  assert.equal(banks[0].name, 'Santander');
  applyOffer(banks, { ...campaign, endDate: '2027-01-15', url: 'https://s.pt/domiciliar-ordenado-clientes-atuais' }, offer);
  assert.equal(banks[1].name, 'Santander (já clientes)');
});
