/**
 * Jest `setupFiles`. Some Nest packages are still CommonJS (`@nestjs/throttler`)
 * and `require()` these ES modules. Jest rejects that as a cycle when a test
 * file's own imports are still loading them, so they are loaded first.
 */
import '@nestjs/common';
import '@nestjs/core';
