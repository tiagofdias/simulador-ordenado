import test from 'node:test';
import assert from 'node:assert/strict';
import { detectCampaign, findCampaignLinks, isKnownCampaign, mergeDetected, expireByDate } from '../updater/campaigns.js';

const TODAY = '2026-12-26';
const page = ({ title = '', meta = '', h1 = '', body = '' }) =>
  `<html><head><title>${title}</title><meta name="description" content="${meta}"></head>
   <body><nav>Ordenado até 01/01/2027</nav><h1>${h1}</h1><p>${body}</p></body></html>`;
const detect = p => detectCampaign({ html: page(p), url: 'https://banco.pt/x', today: TODAY });

test('BCP: usa o fim do período de adesão, não os prazos posteriores', () => {
  const c = detect({
    title: 'Domiciliação de Ordenado - Campanha Pingo Doce',
    body: 'Clientes que abram a 1.ª conta entre 16/10/2026 a 15/01/2027. Domicilie até 05/02/2027 e registe-se até 15/02/2027. Não titulares em 15/10/2026.'
  });
  assert.equal(c.endDate, '2027-01-15');
  assert.deepEqual(c.amounts, []);
});

test('Santander: infere o ano de "Até 30/12" e ignora o salário mínimo como prémio', () => {
  const c = detect({
    title: 'Domiciliar Ordenado: ganhe 1.000€ em pontos',
    meta: 'Para ordenados a partir de 1.200€ líquidos.',
    body: 'Fidelização de 25 meses. Até 30/12. Para novos clientes. Depósito: até 31 de dezembro de 2026.'
  });
  assert.equal(c.endDate, '2026-12-30');
  assert.deepEqual(c.amounts, [1000]);
});

test('Bankinter: lê o período da campanha e o prémio do título', () => {
  const c = detect({
    title: 'Domicilie o seu ordenado e receba 300€ - Bankinter',
    meta: 'Mínimo de 1.500€ líquidos/mês.',
    body: 'A Campanha decorre entre 16 de novembro de 2026 e 31 de janeiro de 2027.'
  });
  assert.equal(c.endDate, '2027-01-31');
  assert.deepEqual(c.amounts, [300]);
});

test('BPI: ignora datas passadas e lê anos com dois dígitos', () => {
  const c = detect({
    title: 'O seu ordenado no BPI vale mais em Cartão Continente',
    meta: 'Campanha válida de 1 de fevereiro e 31 de maio de 2026.',
    h1: 'Receba 300€ em Cartão Continente',
    body: 'Campanha válida até 31/12/26.'
  });
  assert.equal(c.endDate, '2026-12-31');
  assert.deepEqual(c.amounts, [300]);
});

test('uma página de ordenado sem prazo não é uma campanha', () => {
  assert.equal(detect({ title: 'Domiciliar o Ordenado ActivoBank', body: 'Ordenado igual ou superior a 750€ líquidos.' }), null);
});

test('uma campanha terminada não é detetada', () => {
  assert.equal(detect({ title: 'Domicilie o ordenado e receba 300€', body: 'Campanha válida até 31/08/2026.' }), null);
});

test('uma campanha que não é de ordenado não é detetada', () => {
  assert.equal(detect({ title: 'Depósito a prazo: receba 3%', body: 'Campanha válida até 31/12/2026. Domicilie o ordenado.' }), null);
});

test('descobre ligações de ordenado só no domínio do banco', () => {
  const html = `<a href="/campanha-domiciliar-ordenado#a">x</a><a href="/nova">Traga o seu ordenado</a>
    <a href="https://outro.pt/ordenado">x</a><a href="/ordenado.pdf">x</a><a href="/cartoes">Cartões</a>
    <a href="javascript:ordenado()">x</a><a href="/campanha-domiciliar-ordenado">dup</a>`;
  assert.deepEqual(findCampaignLinks(html, 'https://www.banco.pt/contas'),
    ['https://www.banco.pt/campanha-domiciliar-ordenado', 'https://www.banco.pt/nova']);
});

const abanca = { id: 'abanca', status: 'active', expiryDate: '2027-01-31', calcParams: { type: 'fixed_tiered', tiers: [{ minSalary: 1000, amount: 400 }] } };

test('reconhece a campanha que já está no ranking', () => {
  assert.equal(isKnownCampaign([abanca], { endDate: '2027-01-31', amounts: [400] }), true);
  assert.equal(isKnownCampaign([abanca], { endDate: '2027-01-31', amounts: [600] }), false);
  assert.equal(isKnownCampaign([abanca], { endDate: '2027-03-31', amounts: [400] }), false);
  assert.equal(isKnownCampaign([{ ...abanca, status: 'expired' }], { endDate: '2027-01-31', amounts: [400] }), false);
});

test('duas páginas da mesma campanha dão uma só entrada', () => {
  const a = { bankId: 'b', url: 'https://b.pt/1', endDate: '2027-01-31', amounts: [300] };
  assert.equal(mergeDetected([], [a, { ...a, url: 'https://b.pt/2' }], new Set(['https://b.pt/1', 'https://b.pt/2']), TODAY).length, 1);
});

test('mantém uma campanha quando a página falhou, e larga-a quando saiu do ar ou terminou', () => {
  const c = { bankId: 'b', url: 'https://b.pt/1', endDate: '2027-01-31', amounts: [300], firstSeen: '2026-12-01' };
  assert.equal(mergeDetected([c], [], new Set(), TODAY).length, 1);
  assert.equal(mergeDetected([c], [], new Set([c.url]), TODAY).length, 0);
  assert.equal(mergeDetected([{ ...c, endDate: '2026-12-25' }], [], new Set(), TODAY).length, 0);
  assert.equal(mergeDetected([c], [{ ...c, firstSeen: undefined }], new Set([c.url]), TODAY)[0].firstSeen, '2026-12-01');
});

test('expira pela data mesmo sem acesso ao site, mas não no último dia', () => {
  const b = { id: 'x', name: 'X', status: 'active', expiryDate: '2026-12-26' };
  assert.equal(expireByDate(b, '2026-12-26'), false);
  assert.equal(b.status, 'active');
  assert.equal(expireByDate(b, '2026-12-27'), true);
  assert.equal(b.statusLabel, 'Expirado em 26/12/2026');
});
test('ignora parâmetros de publicidade nas ligações', () => {
  const html = '<a href="/ordenado">x</a><a href="/ordenado?ad_source=sitep&utm_medium=b">y</a><a href="/doc?ref=1">ordenado</a>';
  assert.deepEqual(findCampaignLinks(html, 'https://b.pt/'), ['https://b.pt/ordenado', 'https://b.pt/doc?ref=1']);
});
test('um artigo sobre salários não é uma campanha', () => {
  const body = 'Domicilie o ordenado. Campanha até 30/12.';
  assert.equal(detect({ title: 'Simulador de salário líquido: calcule quanto vai receber', body }), null);
  assert.equal(detect({ title: 'Quanto vai receber de ordenado em 2027', body }), null);
});
