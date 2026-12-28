'use strict';

class FixtureReporter {
  onStdOut(chunk) { process.stdout.write(chunk); }
  onStdErr(chunk) { process.stderr.write(chunk); }
  onError(error) { process.stderr.write(String(error.stack || error.message) + '\n'); }
  onTestEnd(_test, result) {
    if (result.status === 'passed') process.stderr.write('PASSED TEST: ' + _test.title + '\n');
    if (result.errors.length) process.stderr.write('FAILED TEST: ' + _test.title + '\n');
    for (const error of result.errors)
      process.stderr.write(String(error.stack || error.message) + '\n');
  }
}
module.exports = FixtureReporter;
