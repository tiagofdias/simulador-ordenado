import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const { sources } = read('../updater/config.json');

test('todas as fontes de bancos têm nome e endereços https válidos', () => {
  for (const [id, s] of Object.entries(sources)) {
    if (id === 'igcp_ca') continue;
    assert.ok(s.name, id);
    for (const u of [s.url, ...(s.campaignPages || [])]) assert.equal(new URL(u).protocol, 'https:', id);
  }
});
test('todos os bancos do simulador têm fonte', () => {
  for (const b of read('../data/banks.json').banks) assert.ok(sources[b.id.replace(/-campanha.*/, '')], b.id);
});
