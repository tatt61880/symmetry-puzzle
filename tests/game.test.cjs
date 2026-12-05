const { describe } = require('node:test');
const registerGameTests = require('../src/test.js');

registerGameTests();
describe('収録レベルのデータ', () => {
  for (const mode of ['line', 'point', 'special']) {
    registerGameTests(mode);
  }
});
