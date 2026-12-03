// Tests der Hilfsfunktionen (ohne Emulator)
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { csvZelle } from '../src/gemeinsam.js';
import { kalenderwoche } from '../src/auswertung.js';

describe('CSV-Export', () => {
  test('Formeln werden entschärft', () => {
    assert.equal(csvZelle('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
    assert.equal(csvZelle('+49 2133'), '"\'+49 2133"');
    assert.equal(csvZelle('-1'), '"\'-1"');
    assert.equal(csvZelle('@SUMME(A1)'), '"\'@SUMME(A1)"');
  });
  test('Normale Werte bleiben unverändert', () => {
    assert.equal(csvZelle('Müller-Lüdenscheidt'), '"Müller-Lüdenscheidt"');
    assert.equal(csvZelle(''), '""');
    assert.equal(csvZelle(undefined), '""');
  });
});

describe('Kalenderwoche', () => {
  test('ISO-Wochen', () => {
    assert.deepEqual(kalenderwoche('2026-12-03'), { jahr: 2026, kw: 49 });
    assert.deepEqual(kalenderwoche('2027-01-01'), { jahr: 2026, kw: 53 });
    assert.deepEqual(kalenderwoche('2027-01-04'), { jahr: 2027, kw: 1 });
    assert.deepEqual(kalenderwoche('2025-12-29'), { jahr: 2026, kw: 1 });
  });
});
