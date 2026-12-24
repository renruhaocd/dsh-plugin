import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));

test('the package is installable as a DSH bundle', () => {
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml');
  const patch = fs.readFileSync(new URL(manifest.dsh.bundle.patch, root), 'utf8');
  assert.match(patch, /insert:/);
  assert.match(patch, /name:\s*dsh-variable/);
  assert.equal(manifest.dsh.client.platform, 'web');
});

test('the package is ready to publish and to be listed', () => {
  assert.equal(manifest.private, undefined, 'private must be removed before npm publish');
  assert.equal(manifest.license, 'MIT');
  assert.ok(fs.existsSync(new URL('LICENSE', root)), 'LICENSE exists');
  assert.equal(typeof manifest.repository, 'object');
  assert.match(manifest.repository.url, /github\.com\/renruhaocd\/dsh-variable/);
  assert.ok(Array.isArray(manifest.keywords) && manifest.keywords.includes('dsh-plugin'));
  assert.ok(manifest.files.includes('LICENSE'));
  assert.ok(manifest.files.includes('cordis.patch.yml'));
  assert.ok(manifest.files.includes('client.js'));
  assert.equal(manifest.publishConfig?.access, 'public');
});
