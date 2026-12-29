import { verifyKnoloReceiptBundleV1 } from '@knolo/core';
import checks, { compare, subjects, withoutLastTerm } from '../checks/index.mjs';
import { BROKEN, HELD, mountPinned, readClaims, recheck } from '../src/claims.mjs';

const $ = (id) => document.getElementById(id);
const MAIN = 'same-output';
const VERDICT = { HELD: 'Held', BROKEN: 'Broken', UNCHECKED: 'Not checked' };
const count = (value) => value.toLocaleString('en');
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

let run = 0;
let note = null;
let failures = [];
let shown = 0;

async function load(file, as) {
  const response = await fetch(file);
  if (!response.ok) throw new Error(`Could not load ${file} (${response.status}).`);
  return as === 'json' ? response.json() : new Uint8Array(await response.arrayBuffer());
}

// One mark per input, filled in row by row as the check goes.
class Field {
  constructor(canvas, total) {
    this.canvas = canvas;
    this.total = total;
    this.done = 0;
    this.lit = [];
    const width = canvas.clientWidth;
    this.columns = width < 420 ? 125 : 200;
    this.rows = Math.ceil(total / this.columns);
    this.cell = width / this.columns;
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(this.rows * this.cell * scale);
    canvas.style.height = `${this.rows * this.cell}px`;
    this.context = canvas.getContext('2d');
    this.context.scale(scale, scale);
    this.colors = { mark: css('--mark'), field: css('--field'), broken: css('--broken'), ink: css('--ink') };
  }
  at(index) {
    return [
      ((index % this.columns) + 0.5) * this.cell,
      (Math.floor(index / this.columns) + 0.5) * this.cell,
    ];
  }
  advance(done) {
    this.context.fillStyle = this.colors.mark;
    const size = this.cell * 0.5;
    for (let index = this.done; index < done; index += 1) {
      const [x, y] = this.at(index);
      this.context.fillRect(x - size / 2, y - size / 2, size, size);
    }
    this.done = done;
    this.light();
  }
  light(selected) {
    for (const index of this.lit) {
      const [x, y] = this.at(index);
      this.context.beginPath();
      this.context.arc(x, y, 5, 0, Math.PI * 2);
      this.context.fillStyle = this.colors.broken;
      this.context.fill();
      this.context.lineWidth = 2.5;
      this.context.strokeStyle = index === selected ? this.colors.ink : this.colors.field;
      this.context.stroke();
    }
  }
  nearest(event) {
    const box = this.canvas.getBoundingClientRect();
    let best = -1;
    let distance = 18;
    this.lit.forEach((index, position) => {
      const [x, y] = this.at(index);
      const away = Math.hypot(x - (event.clientX - box.left), y - (event.clientY - box.top));
      if (away < distance) [best, distance] = [position, away];
    });
    return best;
  }
}

const pause = () => new Promise((resolve) => setTimeout(resolve));

// Goes through the same comparison as the command line, in short steps so the
// page can draw between them.
async function step(cases, token, onStep) {
  let done = 0;
  let next = performance.now() + 14;
  for (const failure of cases) {
    done += 1;
    if (failure) onStep(done, failure);
    if (performance.now() > next) {
      onStep(done);
      await pause();
      if (token !== run) throw new DOMException('Replaced by another run.', 'AbortError');
      next = performance.now() + 14;
    }
  }
  onStep(done);
}

let limitField = null;

function watched(token) {
  const original = checks['same-output-as-published'];
  const both = async (candidate, { cases, seed }, onTypical, onLimit) => {
    await step(compare(candidate, cases, seed, false), token, onTypical);
    await step(compare(candidate, cases, seed, true), token, onLimit);
  };
  return {
    ...checks,
    'same-output-as-published': {
      ...original,
      async knownBad(values) {
        let caught = 0;
        const tally = (_, failure) => { if (failure) caught += 1; };
        say('First, the check has to catch a version we broke on purpose.');
        await both(withoutLastTerm, values, tally, tally);
        return { held: caught === 0 };
      },
      async run({ file, ...values }) {
        say('It caught that one. Now the version in the note.');
        const draw = (name) => {
          const field = new Field($(name), values.cases);
          if (name === 'limit') limitField = field;
          return (done, failure) => {
            if (failure) {
              field.lit.push(done - 1);
              if (name === 'limit') failures.push(failure);
            } else field.advance(done);
            const text = `${count(field.lit.length)} of ${count(done)} differ`;
            $(`${name}-count`).textContent = text;
            $(`${name}-count`).className = field.lit.length ? 'broken' : '';
            if (done === values.cases) $(name).setAttribute('aria-label', text);
          };
        };
        const typical = draw('typical');
        const limit = draw('limit');
        await both(subjects[file], values, typical, limit);
        return { held: failures.length === 0, detail: '' };
      },
    },
  };
}

function say(text, tone = '') {
  $('status').textContent = text;
  $('status').className = `status ${tone}`;
}

function show(position) {
  shown = (position + failures.length) % failures.length;
  const { query, expected, actual } = failures[shown];
  const added = (text) => text.slice(query.length).trim() || 'nothing';
  $('failure-title').textContent = `Different answer ${shown + 1} of ${failures.length}`;
  $('query').textContent = query;
  $('expected').textContent = added(expected);
  $('actual').textContent = added(actual);
  $('failure').hidden = false;
  limitField.light(limitField.lit[shown]);
}

function reset() {
  run += 1;
  failures = [];
  limitField = null;
  say('');
  $('failure').hidden = true;
  $('others').hidden = true;
  $('limit').className = '';
  for (const name of ['typical', 'limit']) {
    new Field($(name), 20000);
    $(`${name}-count`).textContent = 'Not run yet';
    $(`${name}-count`).className = '';
  }
}

async function choose(edition) {
  reset();
  const token = run;
  $('run').disabled = true;
  $('receipt').textContent = 'Checking the receipt.';
  try {
    const [pins, bytes, bundle] = await Promise.all([
      load('proof/pins.json', 'json'),
      load(`packs/${edition}/handoff.v5`),
      load(`proof/${edition}.receipt.json`, 'json'),
    ]);
    const image = await mountPinned(bytes, pins[edition]);
    const receipt = verifyKnoloReceiptBundleV1(bundle, bytes);
    if (token !== run) return;
    if (receipt?.ok === false) throw new Error('The receipt does not verify.');
    note = readClaims(image);
    $('claim').textContent = `“${note.find(({ id }) => id === MAIN).says}”`;
    $('receipt').textContent =
      'The receipt verifies. It shows that this sentence came from this note, not that the sentence is true.';
    $('tests').textContent = `The check ${checks['same-output-as-published'].tests}.`;
    $('run').disabled = false;
  } catch (error) {
    if (token === run) $('receipt').textContent = `The note could not be checked. ${error.message}`;
  }
}

async function start() {
  reset();
  const token = run;
  $('run').disabled = true;
  const options = {
    checks: watched(token),
    readSubject: (file) => load(file).catch(() => null),
  };
  try {
    const result = await recheck(note.find(({ id }) => id === MAIN), options);
    if (token !== run) return;
    if (result.verdict === BROKEN) {
      say(`The claim is broken: ${failures.length} inputs give a different answer.`, 'broken');
      $('limit').className = 'lit';
      show(0);
    } else if (result.verdict === HELD) {
      say('The claim held. That means no difference was found, not that there is none.', 'held');
    } else say(`Not checked: ${result.detail}.`);
    const items = [];
    for (const claim of note.filter(({ id }) => id !== MAIN)) {
      const { says, verdict, detail } = await recheck(claim, options);
      const item = document.createElement('li');
      const line = document.createElement('strong');
      const why = document.createElement('p');
      line.textContent = says;
      why.textContent = `${VERDICT[verdict]}: ${detail}.`;
      item.append(line, why);
      items.push(item);
    }
    if (token !== run) return;
    $('other-claims').replaceChildren(...items);
    $('others').hidden = items.length === 0;
  } catch (error) {
    if (token === run) say(`The check stopped. ${error.message}`, 'broken');
  } finally {
    if (token === run) $('run').disabled = false;
  }
}

$('run').addEventListener('click', start);
$('previous').addEventListener('click', () => show(shown - 1));
$('next').addEventListener('click', () => show(shown + 1));
$('limit').addEventListener('click', (event) => {
  if (!failures.length || $('failure').hidden) return;
  const position = limitField.nearest(event);
  if (position >= 0) show(position);
});
for (const input of document.querySelectorAll('[name=edition]')) {
  input.addEventListener('change', () => choose(input.value));
}
choose(document.querySelector('[name=edition]:checked').value);
