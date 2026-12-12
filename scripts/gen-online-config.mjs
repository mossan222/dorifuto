// SPEC 15.8: course data → /v1/config/boards (JSON) for the online ranking.
//   npm run online-config                      → prints the JSON and writes online-config.json
//   firebase database:set /v1/config/boards online-config.json   (or import it in the Firebase console)
// Put the config BEFORE a course version bump goes live: an unknown board rejects every write.
// The values come from src/online/ranking/boardKey.ts (boardConfigs), loaded through Vite so the
// TypeScript course data is used as is (ranking.test.ts checks them against SPEC 15.6).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = process.argv[2] ?? 'online-config.json';

const { module: boards } = await runnerImport('/src/online/ranking/boardKey.ts', { root, configFile: false, logLevel: 'error' });
const { module: courses } = await runnerImport('/src/courses/index.ts', { root, configFile: false, logLevel: 'error' });
const config = boards.boardConfigs(courses.COURSES);
const json = JSON.stringify(config, null, 2);
writeFileSync(new URL(`../${out}`, import.meta.url), json + '\n');
console.log(json);
console.log(`\n→ ${out}（firebase database:set /v1/config/boards ${out}）`);
