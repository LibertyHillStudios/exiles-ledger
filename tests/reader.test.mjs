// A read of a tooltip picture keeps the whole tooltip: its properties, requirements and item level
// as well as its modifiers. These tests hold the rules that decide which read lines are kept.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readFromModel } from '../companion/lib/hoverreader.mjs';
import { confirmNumbers, indexWording, itemFromRead, possible } from '../companion/lib/tooltip.mjs';

const root = new URL('..', import.meta.url).pathname;
const data = (name) => JSON.parse(readFileSync(join(root, 'companion/data', name), 'utf8'));
const index = indexWording(data('wording.json'), data('stackables.json').items);
const base = (name) => index.bases.get(name.toLowerCase());
const line = (text, colour = 'white', numberConf = 95) => ({ text, colour, numberConf });
const byModel = (text, colour = 'white') => ({ text, colour, by: 'model' });

// ---- whose item the pointer is over ---------------------------------------------------------------
test('a granted skill is kept as the base\'s own line, though it has a property\'s shape and a stray letter before it', () => {
  const r = itemFromRead({ rarity: 'Rare', header: ['Thunder Roar', 'Voltaic Staff'], sections: [
    [line('Staff')], [line('Requires: Level 4')], [line('N Grants Skill: LEVEL 4 LIGHTNING BOLT', 'blue')],
    [line('47% INCREASED LIGHTNING DAMAGE', 'blue'), line('+1 TO LEVEL OF ALL LIGHTNING SPELL SKILLS', 'blue')],
  ] }, index);
  assert.equal(r.notSure, 0);
  assert.deepEqual(r.parsed.implicit, ['Grants Skill: Level 4 Lightning Bolt']);
  assert.equal(r.parsed.requirements.level, 4);
  // A level the game does not grant is not kept.
  const bad = itemFromRead({ rarity: 'Rare', header: ['Thunder Roar', 'Voltaic Staff'], sections: [[line('Grants Skill: Level 30 Lightning Bolt', 'blue')], [line('47% increased Lightning Damage', 'blue')]] }, index);
  assert.deepEqual(bad.parsed.implicit, []);
  assert.equal(bad.notSure, 1);
});

// ---- a number only the model read ------------------------------------------------------------------
test('a number only the model read must be possible for the base and the item\'s own lines', () => {
  const mail = base('Scale Mail'); // 164 armour, 147 evasion
  assert.equal(mail.armour.Armour, 164);
  assert.equal(possible('armour', '164', mail), true);
  assert.equal(possible('armour', '196', mail), true, '20% quality');
  assert.equal(possible('armour', '150', mail), false, 'under the base');
  assert.equal(possible('armour', '163', mail), false, 'one under the base is still under it');
  assert.equal(possible('armour', '264', mail), false, 'over what quality alone gives');
  // (164 + 20) x 1.30 = 239.2, and up to 20% quality on top.
  const lines = ['+20 to Armour', '30% increased Armour and Evasion'];
  assert.equal(possible('armour', '239', mail, lines), true);
  assert.equal(possible('armour', '287', mail, lines), true);
  assert.equal(possible('armour', '164', mail, lines), false, 'the lines were not counted');
  assert.equal(possible('armour', '300', mail, lines), false);
  assert.equal(possible('evasion rating', '191', mail, lines), true, '147 x 1.30');
  assert.equal(possible('energy shield', '50', mail), false, 'the base has none');

  const bow = base('Bombard Crossbow'); // 14-56, 1.65 attacks, 5% critical hits, 0.75 reload
  assert.equal(possible('physical damage', '14-56', bow), true);
  assert.equal(possible('physical damage', '16-67', bow), true, '20% quality');
  assert.equal(possible('physical damage', '14-86', bow), false);
  assert.equal(possible('physical damage', '56-14', bow), false);
  assert.equal(possible('physical damage', '24-78', bow, ['Adds 4 to 9 Physical Damage', '20% increased Physical Damage']), true, '(14+4, 56+9) x 1.20');
  assert.equal(possible('attacks per second', '1.65', bow), true);
  assert.equal(possible('attacks per second', '1.82', bow, ['10% increased Attack Speed']), true);
  assert.equal(possible('attacks per second', '1.85', bow), false);
  assert.equal(possible('critical hit chance', '5.00%', bow), true);
  assert.equal(possible('critical hit chance', '6.50%', bow), false);
  assert.equal(possible('critical hit chance', '6.50%', bow, ['+1.5% to Critical Hit Chance']), true);
  assert.equal(possible('reload time', '0.75', bow), true);
  assert.equal(possible('reload time', '0.57', bow), false);
  assert.equal(possible('fire damage', '4-9', bow, ['Adds 4 to 9 Fire Damage']), true);
  assert.equal(possible('fire damage', '4-19', bow, ['Adds 4 to 9 Fire Damage']), false);
  assert.equal(possible('fire damage', '4-9', bow), false, 'no line gives it');

  assert.equal(possible('spirit', '100', base('Rattling Sceptre')), true);
  assert.equal(possible('spirit', '90', base('Rattling Sceptre')), false);
  assert.equal(possible('block chance', '20%', base('Wooden Buckler')), true);
  assert.equal(possible('block chance', '40%', base('Wooden Buckler')), false);
  assert.equal(possible('quality', '+12%', mail), true);
  assert.equal(possible('quality', '+120%', mail), false);
  assert.equal(possible('item level', '31', mail), true);
  assert.equal(possible('item level', '310', mail), false);
  assert.equal(possible('limited to', '1', mail), false, 'a property with no rule is not kept on the model\'s word');
});

test('the model\'s read of a whole tooltip becomes the full item, and a number that cannot be is left out of it', () => {
  const read = (armour, level) => readFromModel({ titleColour: 'yellow', header: ['Dusk Shell', 'Scale Mail'], sections: [
    [{ text: 'Body Armour', colour: 'grey' }],
    [{ text: `Armour: ${armour}`, colour: 'white' }, { text: 'Evasion Rating: 147', colour: 'white' }],
    [{ text: `Requires: Level ${level}, 34 Str, 34 Dex`, colour: 'white' }],
    [{ text: 'Item Level: 39', colour: 'white' }],
    [{ text: '+31 to maximum Life', colour: 'blue' }, { text: '+18% to Fire Resistance', colour: 'blue' }],
  ] });
  const good = itemFromRead(read(164, 37), index);
  assert.equal(good.notSure, 0);
  assert.equal(good.text, ['Item Class: Body Armours', 'Rarity: Rare', 'Dusk Shell', 'Scale Mail', '--------', 'Armour: 164', 'Evasion Rating: 147', '--------',
    'Requires: Level 37, 34 Str, 34 Dex', '--------', 'Item Level: 39', '--------', '+31 to maximum Life', '+18% to Fire Resistance'].join('\n'));
  assert.equal(good.parsed.itemLevel, 39);
  assert.equal(good.lines.find((l) => l.text === 'Armour: 164').by, 'model');
  // 764 armour is not a Scale Mail with these lines; a level under the base's own 37 is not its requirement.
  const bad = itemFromRead(read(764, 7), index);
  assert.ok(!bad.text.includes('764') && bad.text.includes('Evasion Rating: 147'));
  assert.ok(!bad.text.includes('Requires'));
  assert.equal(bad.notSure, 2);
});

test('every line the model read is marked as the model\'s, from its text or from the object already read', () => {
  const answer = { titleColour: 'blue', header: ['Sapphire Ring'], sections: [[{ text: '+25% to Cold Resistance', colour: 'blue' }, { text: 'a ? in it', colour: 'blue' }]] };
  for (const given of [answer, `Here it is: ${JSON.stringify(answer)}`]) {
    const r = readFromModel(given);
    assert.equal(r.rarity, 'Magic');
    assert.deepEqual(r.sections, [[{ text: '+25% to Cold Resistance', colour: 'blue', by: 'model' }]]);
  }
  assert.throws(() => readFromModel('no object here'), /no JSON/);
});

// ---- two readers on one tooltip --------------------------------------------------------------------
test('a number the text reader was not sure of is kept when the model read the same number on the same line', () => {
  const first = { rarity: 'Rare', header: ['Dusk Shell', 'Scale Mail'], sections: [[line('ARMOUR: 164', 'white', 41), line('EVASION RATlNG: 147', 'white', 52)], [line('+31 TO MAXIMUM LIFE', 'blue', 96)]] };
  const alone = itemFromRead(first, index);
  assert.equal(alone.notSure, 2);
  assert.ok(!alone.text.includes('Armour: 164'));
  const model = (armour) => readFromModel({ titleColour: 'yellow', header: ['Dusk Shell', 'Scale Mail'], sections: [[{ text: `Armour: ${armour}`, colour: 'white' }, { text: 'Evasion Rating: 147', colour: 'white' }]] });
  const both = itemFromRead(confirmNumbers(first, model(164)), index);
  assert.equal(both.notSure, 0);
  assert.ok(both.text.includes('Armour: 164\nEvasion Rating: 147'));
  // The model reading another number confirms nothing.
  const differ = itemFromRead(confirmNumbers(first, model(184)), index);
  assert.ok(!differ.text.includes('Armour:') && differ.text.includes('Evasion Rating: 147'));
  // A line read clearly is left as it was, and the same digits on another line confirm nothing.
  const other = confirmNumbers({ ...first, sections: [[line('ARMOUR: 147', 'white', 41)]] }, model(164));
  assert.equal(other.sections[0][0].numberConf, 41);
});

// ---- an item told by its name -----------------------------------------------------------------------
test('a rune the model read keeps the count it read, and the text reader still needs to be sure of its own', () => {
  const rune = (stack) => itemFromRead({ rarity: null, header: ['Lesser Vision Rune'], sections: [[stack, { text: 'Rune', colour: 'grey' }]] }, index);
  assert.equal(index.stackables.get('lesser vision rune').stack, null, 'the data has no largest stack for a rune');
  assert.ok(rune(byModel('Stack Size: 2/10')).text.endsWith('Lesser Vision Rune\n--------\nStack Size: 2/10'));
  assert.ok(rune(line('Stack Size: 2/10', 'white', 90)).text.endsWith('Stack Size: 2/10'));
  assert.ok(!rune(line('Stack Size: 2/10', 'white', 30)).text.includes('Stack Size'));
  assert.ok(!rune(byModel('Stack Size: 12/10')).text.includes('Stack Size'), 'more than the stack holds');
});
