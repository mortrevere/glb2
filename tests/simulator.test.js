'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync, spawnSync} = require('node:child_process');
const {mkdtempSync, readFileSync, rmSync} = require('node:fs');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const vm = require('node:vm');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const core = read('simulator.html').match(/<script id="simulatorCore">([\s\S]*?)<\/script>/)[1];
const {presets, transpile, workerSource} = vm.runInNewContext(core + '\n({presets, transpile, workerSource})');
const example = read('SIMULATOR.md').split('```js')[1].split('```')[0];

const distribute = vm.runInNewContext(read('simulator-3d.js') + '\ndistributeLight');

test('A recessed LED under a crossbar lights both adjacent bays equally', () => {
  const bays = Array.from({length: 4}, () => ({sources: [], weight: 0}));
  distribute(bays, 1, .966 / bays.length);
  assert.deepEqual(bays.map(bay => bay.weight), [0, .5, .5, 0]);
});

test('The fixture distributes every LED once, including at the ends', () => {
  for (const count of [1, 11, 240, 1000]) {
    const bays = Array.from({length: 16}, () => ({sources: [], weight: 0}));
    distribute(bays, count, .966 / bays.length);
    const totals = Array(count).fill(0);
    for (const bay of bays) {
      for (const {index, weight} of bay.sources) {
        assert.ok(weight > 0 && weight <= 1);
        totals[index] += weight;
      }
    }
    assert.deepEqual(totals, Array(count).fill(1));
  }
});

test('The sketch uses valid saved settings and the current strip length', () => {
  const sketch = transpile(example, {'Delay (ms)': 500, 'Solid color': '#112233', Reverse: true}, 17);
  assert.match(sketch, /#define NUM_LEDS 17/);
  assert.match(sketch, /0x112233/);
  assert.match(sketch, /v_reverse = true/);
  assert.match(sketch, /v_speed = 30\.0/);
  assert.doesNotMatch(sketch, /slider\(|colorPicker\(|toggle\(|select\(/);
});

test('The translator reports unsupported code without running it', () => {
  assert.throws(() => transpile('clear();\nwhile (true) {}', {}, 1), /Line 2/);
  assert.throws(() => transpile('const c = slider("x", frame, 0, 100);', {}, 1), /literal/);
  assert.throws(() => transpile('leds[0] = 123;', {}, 1), /CRGB/);
  assert.throws(() => transpile('fill(RED);\nif (true) {', {}, 1), /Line 2/);
  assert.match(transpile('/* delay(10); */ clear();', {}, 1), /FastLED.show\(\)/);
});

const compiler = process.env.CXX || 'c++';
const available = !spawnSync(compiler, ['--version']).error;
const count = 9, frames = 60;
const custom = `state.x ??= 0;
state.x = state.x + 1;
const i = wrap(state.x - 4);
leds[i] = rgb(random(10, 100), 245.9, Math.sin(time / 10) * 260);
leds[wrap(i - 2)] = leds[i];
delay(10.5);`;

for (const {name, code, values = {}} of [
  ...presets,
  {name: 'Guide example', code: example},
  {name: 'Reverse', code: example, values: {Reverse: true, Style: 'Solid', 'Solid color': '#abc456'}},
  {name: 'Persistent state', code: custom}
]) {
  test(name, t => {
    const sketch = transpile(code, values, count);
    assert.match(sketch, /void loop\(\)/);
    if (!available) return t.skip('Set CXX to a C++ compiler to compare frames.');

    const dir = mkdtempSync(join(tmpdir(), 'glb2-'));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    const binary = join(dir, 'sketch');
    const main = 'int main() { setup(); for (int i = 0; i < ' + frames + '; i++) loop(); return 0; }';
    execFileSync(compiler, ['-std=c++11', '-I', __dirname, '-x', 'c++', '-', '-o', binary], {input: sketch + main});
    const output = execFileSync(binary, {encoding: 'utf8', timeout: 5000}).trim().split('\n');
    assert.equal(output.length, frames);

    const worker = {self: {}, postMessage(data) { worker.result = data; }};
    vm.runInNewContext('Math.random = () => 0.75;\n' + workerSource, worker);
    for (let frame = 0; frame < frames; frame++) {
      worker.self.onmessage({data: frame ? {values} : {code, values, count}});
      const {leds, duration, error} = worker.result;
      assert.equal(error, undefined);
      assert.equal(output[frame], leds.join('') + ' ' + Math.round(duration), 'Frame ' + frame);
    }
  });
}
