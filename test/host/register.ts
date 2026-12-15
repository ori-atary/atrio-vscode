// Loaded by mocha before the host tests: the 'vscode' module becomes the stand-in, and day boundaries use UTC.
import { install } from './fakeVscode';
process.env.TZ = 'UTC';
install();
