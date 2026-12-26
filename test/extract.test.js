import test from 'node:test';
import assert from 'node:assert/strict';
import { validateOffer, applyOffer, extractOffer } from '../updater/extract.js';

const campaign = { bankId: 'bankinter', url: 'https://www.bankinter.pt/d', endDate: '2027-01-31', amounts: [300] };
const text = 'Domicilie e receba 300€. Mínimo de 1.500€ líquidos/mês. Isenção nos primeiros 3 meses. Comissão de 20,00€/trimestre.';
const offer = {
  supported: true, reason: '', form: 'dinheiro', rewardLabel: 'Crédito na conta', taxTreatment: 'subject',
  tiers: [{ minSalary: 1500, amount: 300 }], percentage: null, maxAmount: null, fee: 20, feePeriod: 'trimestral', feeIncludesStampDuty: false, freeMonths: 3,
  conditionNote: 'c', newClientNote: 'n',
  evidence: { reward: 'receba 300€', minSalary: 'Mínimo de 1.500€ líquidos/mês', fee: 'Comissão de 20,00€/trimestre' }
};

test('aceita uma oferta cujos valores estão no texto do banco', () => {
  assert.deepEqual(validateOffer(offer, text), []);
});
test('recusa um prémio que não está na citação', () => {
  assert.notEqual(validateOffer({ ...offer, tiers: [{ minSalary: 1500, amount: 500 }] }, text).length, 0);
});
test('recusa uma citação inventada', () => {
  assert.notEqual(validateOffer({ ...offer, evidence: { ...offer.evidence, reward: 'ganhe 300€ já' } }, text).length, 0);
});
test('recusa quando a comissão não é conhecida', () => {
  assert.notEqual(validateOffer({ ...offer, fee: null }, text).length, 0);
});

const banks = () => [{ id: 'bankinter', name: 'Bankinter', status: 'active', calcParams: { type: 'interest' } }];
test('uma campanha nova não apaga a oferta que o banco já tem', () => {
  const b = banks();
  applyOffer(b, campaign, offer);
  assert.deepEqual(b.map(x => x.id), ['bankinter', 'bankinter-campanha']);
  assert.equal(b[1].calcParams.bankPaysIRS, false);
  assert.equal(b[1].fees.monthly, 6.93); // 20 € / 3 + 4% de Imposto do Selo
  applyOffer(b, campaign, offer);
  assert.equal(b.length, 2);
});
test('uma campanha nova substitui a que expirou', () => {
  const b = banks(); b[0].status = 'expired';
  applyOffer(b, campaign, offer);
  assert.equal(b.length, 1);
  assert.equal(b[0].status, 'active');
  assert.equal(b[0].expiryDate, '2027-01-31');
  assert.equal(b[0].url, campaign.url);
});

const client = msg => ({ beta: { messages: { create: async () => msg } } });
test('lê o JSON só quando a resposta terminou normalmente', async () => {
  const content = [{ type: 'text', text: JSON.stringify(offer) }];
  assert.deepEqual(await extractOffer(client({ stop_reason: 'end_turn', content }), 'Bankinter', campaign, text), offer);
  await assert.rejects(extractOffer(client({ stop_reason: 'refusal', content: [] }), 'Bankinter', campaign, text));
});
test('duas campanhas do mesmo banco ficam ambas no ranking', () => {
  const b = banks(); b[0].status = 'expired';
  applyOffer(b, campaign, offer);
  applyOffer(b, { ...campaign, url: 'https://www.bankinter.pt/clientes-atuais' }, offer);
  assert.deepEqual(b.map(x => x.id), ['bankinter', 'bankinter-campanha']);
  assert.equal(new Set(b.map(x => x.url)).size, 2);
});
test('um banco que ainda não estava no simulador entra com a campanha', () => {
  const b = banks();
  applyOffer(b, { ...campaign, bankId: 'bancoctt', bankName: 'Banco CTT' }, offer);
  assert.equal(b[1].id, 'bancoctt');
  assert.equal(b[1].name, 'Banco CTT');
});
