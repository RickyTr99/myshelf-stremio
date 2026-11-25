// Loaded with --import before any test module: the environment must be set before src/config.ts is evaluated.
// (Setting it inside helpers.ts was too late: with top-level await, sibling imports could read the real DATA_DIR.)
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

process.env.TMDB_TOKEN ||= 'test-token';
process.env.LOG_LEVEL = 'error';
process.env.UI_PASSWORD = 'test-password';
// Files written by the code under test (profiles, collection covers) go to a temporary directory.
process.env.DATA_DIR = mkdtempSync(`${tmpdir()}/myshelf-test-`);
