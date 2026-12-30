"""Generate the Rust inventory from Cargo.lock. Python 3.11+, no builds or extraction."""
import hashlib
import json
import pathlib
import re
import subprocess
import tarfile
import tomllib

root = pathlib.Path(__file__).resolve().parents[1]
engine = root / 'engine'
cache = root / '.cache' / 'licenses'
cache.mkdir(parents=True, exist_ok=True)
mit = (root / 'LICENSE').read_text().split('Permission is hereby', 1)[1]
groups = {}
manifest = ['Rust dependencies of the Cloudlake engine', '',
            'All registry packages in engine/Cargo.lock, including tools and other targets.',
            'An entry does not imply the package is linked. For alternative licences we',
            'use MIT where offered, otherwise Apache-2.0 where offered. Additional',
            'notices follow. See engine/vendor/LICENSE and liberty-mutate notices separately.', '']

for item in tomllib.loads((engine / 'Cargo.lock').read_text())['package']:
    if 'source' not in item:
        continue
    assert item['source'] == 'registry+https://github.com/rust-lang/crates.io-index'
    name = item['name']
    key = f"{name}-{item['version']}"
    url = f'https://static.crates.io/crates/{name}/{key}.crate'
    archive = cache / f'{key}.crate'
    if not archive.exists():
        subprocess.run(['curl', '-fsSL', '--retry', '2', url, '-o', archive], check=True)
    if hashlib.sha256(archive.read_bytes()).hexdigest() != item['checksum']:
        raise ValueError(f'Checksum failed for {key}, remove {archive} before retrying')
    with tarfile.open(archive) as tar:
        def read(path):
            return tar.extractfile(f'{key}/{path}').read().decode()
        package = tomllib.loads(read('Cargo.toml'))['package']
        texts = {f.name[len(key)+1:]: read(f.name[len(key)+1:]) for f in tar
                 if f.isfile() and re.search(r'/(licen[cs]e|copying|notice|copyright|authors)', f.name, re.I)}
        entry = f"{key} ({package['license']})"
        if name.startswith('nutype'):
            entry += ' — ' + ', '.join(package['authors'])
        manifest.append(f'{entry}  {url}')
        if not texts:
            source = 'nutype' if name == 'nutype_macros' else name
            if name in ('kinded', 'kinded_macros'):
                # Copyright from the kinded README, licence declared in both manifests.
                texts['MIT'] = 'MIT © Serhii Potapov\n\nPermission is hereby' + mit
            else:
                revision = json.loads(read('.cargo_vcs_info.json'))['git']['sha1']
                filename = 'LICENSE' if source == 'i_key_sort' else 'LICENSE-MIT'
                link = f"{package['repository']}/blob/{revision}/{filename}"
                manifest.append('  Licence from ' + link)
                texts[link] = (engine / 'licenses' / f'{source}.license').read_text()
        for path, text in sorted(texts.items()):
            # Include notices even for crates only used by build tools.
            clean = '\n'.join(line.rstrip() for line in text.strip().splitlines())
            groups.setdefault(clean, []).append(f'{key}  {path}')

for body, packages in groups.items():
    manifest.extend(['', '-' * 72, *packages, '', body])
(engine / 'LICENSES.txt').write_text('\n'.join(manifest) + '\n')
