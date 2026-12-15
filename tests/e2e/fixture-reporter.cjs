'use strict';

class FixtureReporter {
  onStdOut(chunk) { process.stdout.write(chunk); }
  onStdErr(chunk) { process.stderr.write(chunk); }
  onError(error) { process.stderr.write(String(error.stack || error.message) + '\n'); }
  onTestEnd(_test, result) {
    for (const error of result.errors)
      process.stderr.write(String(error.stack || error.message) + '\n');
  }
}
module.exports = FixtureReporter;
