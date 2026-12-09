import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';

// Intercept before OS I/O so the RED tests cannot contact the synthetic share.
for (const method of ['stat', 'readFile', 'mkdir', 'readdir', 'writeFile']) {
  const original = fs[method];
  fs[method] = function (file, ...args) {
    if (String(file).includes('glstage-unc-test.invalid')) {
      process.stderr.write(`UNC_IO_ATTEMPT ${method}\n`);
      return Promise.reject(new Error(`UNC_IO_ATTEMPT ${method}`));
    }
    return original.call(this, file, ...args);
  };
}
syncBuiltinESMExports();
