import {createHash} from 'node:crypto';
import {readdir, readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = path.join(root, 'dist');
async function filesIn(directory) {
  const entries = await readdir(directory, {withFileTypes: true});
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? filesIn(path.join(directory, entry.name))
    : path.join(directory, entry.name)))).flat();
}
// Never cache signed-in documents or API responses, just public assets.
const files = (await filesIn(dist)).filter(file => !['index.html', 'sw.js'].includes(path.basename(file))).sort();
const source = await readFile(path.join(root, 'pwa/service-worker.js'), 'utf8');
const hash = createHash('sha256').update(source).update(await readFile(path.join(dist, 'index.html')));
for (const file of files) hash.update(path.relative(dist, file)).update(await readFile(file));
const version = hash.digest('hex').slice(0, 16);
const urls = files.map(file => '/' + path.relative(dist, file).split(path.sep).join('/'));
const worker = source.replace("/* CACHE_NAME */ ''", JSON.stringify(`workout-tracker-static-${version}`))
  .replace('/* PRECACHE_URLS */ []', JSON.stringify(urls));
await writeFile(path.join(dist, 'sw.js'), worker);
console.log(`PWA ${version}: ${urls.length} public assets, API responses excluded.`);
