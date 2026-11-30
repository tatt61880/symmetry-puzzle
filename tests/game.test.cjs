const registerGameTests = require('../src/test.js');

registerGameTests();
for (const mode of ['line', 'point', 'special']) registerGameTests(mode);
