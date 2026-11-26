import test from 'node:test';
import assert from 'node:assert/strict';
import { posicionesSalon } from '../lib/plano-salon.js';
import { CONFIG_MESAS } from '../lib/mesas.js';

test('el plano conserva una posición por cada mesa vigente y deja la pista libre', () => {
  assert.deepEqual(posicionesSalon.map(p => p.numero),CONFIG_MESAS.map(m => m.numero));
  assert.equal(CONFIG_MESAS.filter(m => m.capacidad === 16).length,3);
  for(const p of posicionesSalon) {
    assert(p.x>5 && p.x<95 && p.y>5 && p.y<97);
    const imperial=[1,2,22].includes(p.numero);
    const rx=imperial?2.4:3.5, ry=imperial?8.25:3.6;
    assert(p.x+rx<=38.8 || p.x-rx>=60.3 || p.y+ry<=37.7 || p.y-ry>=84, `La mesa ${p.numero} invade la pista`);
  }
});
