"""Local fixtures only: never invoke a real host service or write its unit."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ReleaseScriptsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.target = self.base / 'sandbox'
        self.target.mkdir()
        (self.target / 'scripts').mkdir()
        (self.target / 'scripts/deploy.sh').write_text('# legacy\n')
        (self.target / 'scripts/deploy.sh').chmod(0o755)
        (self.target / '.next').mkdir()
        (self.target / '.next/BUILD_ID').write_text('running-build')
        for stale in ('.next.staging', '.next.prev'):
            (self.target / stale).mkdir()
            (self.target / stale / 'stale').write_text('excluded')
        (self.target / '.env.example').write_text('EXAMPLE=template\n')
        self.shared_env = {'.env': 'PRIVATE=shared\n', '.env.production': 'PRIVATE=production\n'}
        for name, content in self.shared_env.items():
            (self.target / name).write_text(content)
        (self.target / 'data').mkdir()
        (self.target / 'data/state').write_text('shared')
        self.bin = self.base / 'bin'
        self.bin.mkdir()
        self.calls = self.base / 'calls'
        self.host_unit = self.base / 'host.service'
        self.host_unit.write_text('production unit unchanged')
        # Fail on any service call or attempted host unit copy, even on Linux CI.
        self.wrapper('systemctl', 'echo systemctl >> "$CALLS"; exit 99')
        self.wrapper('cp', 'case "$*" in *"/etc/systemd/system/"*) echo host-write >> "$CALLS"; exit 99;; esac\nexec ' + shutil.which('cp') + ' "$@"')
        self.env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ['PATH'], CALLS=str(self.calls))
        for args in [('init', '-q'), ('add', 'scripts', '.env.example'), ('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')]:
            subprocess.run(['git', '-C', str(self.target), *args], check=True, capture_output=True)

    def wrapper(self, name, body):
        p = self.bin / name
        p.write_text('#!/bin/bash\n' + body + '\n')
        p.chmod(0o755)

    def run_script(self, name, *args, env=None):
        return subprocess.run(['/bin/bash', str(ROOT / 'scripts' / name), '--target', str(self.target), *args], env=env or self.env, text=True, capture_output=True)

    def bootstrap(self):
        result = self.run_script('bootstrap.sh')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        manifest = self.target / 'bootstrap-backup/manifest'
        self.assertIn('UNIT_INSTALLED=false', manifest.read_text())
        self.assertFalse((self.target / 'bootstrap-backup/yyh.service.orig').exists())
        self.assertEqual((self.target / 'current/.next/BUILD_ID').read_text(), 'running-build')
        for excluded in ('.next', '.next.staging', '.next.prev'):
            self.assertFalse((self.target / 'repo' / excluded).exists())
        for excluded in ('.next.staging', '.next.prev'):
            self.assertFalse((self.target / 'current' / excluded).exists())
        self.assertEqual((self.target / 'repo/.env.example').read_text(), 'EXAMPLE=template\n')
        self.assertFalse((self.target / '.env.example').exists())
        self.assertFalse((self.target / 'current/.env.example').exists())
        self.assertEqual(subprocess.check_output(['git', '-C', str(self.target / 'repo'), 'status', '--porcelain', '--untracked-files=no']), b'')
        for name, content in self.shared_env.items():
            self.assertEqual((self.target / name).read_text(), content)
            self.assertFalse((self.target / 'repo' / name).exists())
            self.assertFalse((self.target / 'current' / name).exists())
        return manifest

    def assert_isolated(self):
        self.assertFalse(self.calls.exists(), self.calls.read_text() if self.calls.exists() else '')
        self.assertEqual(self.host_unit.read_text(), 'production unit unchanged')
        self.assertEqual((self.target / 'data/state').read_text(), 'shared')

    def test_sandbox_bootstrap_and_explicit_skip_rollback(self):
        self.bootstrap()
        result = self.run_script('rollback.sh', '--yes', '--skip-service')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.target / '.git').exists())
        self.assertFalse((self.target / 'current').exists())
        self.assertEqual(subprocess.check_output(['git', '-C', str(self.target), 'status', '--porcelain', '--untracked-files=no']), b'')
        for name, content in self.shared_env.items():
            self.assertEqual((self.target / name).read_text(), content)
        self.assert_isolated()

    def test_sandbox_with_old_or_installed_manifest_stays_isolated(self):
        manifest = self.bootstrap()
        original = manifest.read_text()
        for marker in ('', 'UNIT_INSTALLED=true\n'):
            with self.subTest(marker=marker):
                # Keep releases to exercise both manifest variants on one fixture.
                manifest.write_text(original.replace('UNIT_INSTALLED=false\n', marker))
                (self.target / 'bootstrap-backup/yyh.service.orig').write_text('old host unit')
                if not (self.target / 'repo').exists():
                    (self.target / 'repo').mkdir()
                result = self.run_script('rollback.sh', '--yes', '--keep-releases')
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assert_isolated()

    def test_manifest_target_cannot_redirect_sandbox_to_production(self):
        manifest = self.bootstrap()
        manifest.write_text(manifest.read_text().replace('TARGET=' + str(self.target), 'TARGET=/srv/yyh').replace('UNIT_INSTALLED=false', 'UNIT_INSTALLED=true'))
        result = self.run_script('rollback.sh', '--yes', '--skip-service')
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((self.target / '.git').exists())
        self.assert_isolated()

    def test_sandbox_install_unit_rejected_before_mutation(self):
        result = self.run_script('bootstrap.sh', '--install-unit')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('only allowed', result.stderr)
        self.assertFalse((self.target / 'bootstrap-backup').exists())
        self.assert_isolated()

    def test_missing_rsync_fails_before_other_tools_or_mutations(self):
        minimal = self.base / 'minimal'
        minimal.mkdir()
        for name in ('dirname',):
            (minimal / name).symlink_to(shutil.which(name))
        env = dict(self.env, PATH=str(minimal))
        for name in ('bootstrap.sh', 'rollback.sh', 'deploy.sh'):
            with self.subTest(script=name):
                args = [] if name == 'deploy.sh' else ['--target', str(self.target)]
                result = subprocess.run(['/bin/bash', str(ROOT / 'scripts' / name), *args], env=env, text=True, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('rsync is required', result.stderr)
                self.assertFalse((self.target / 'bootstrap-backup').exists())
        self.assert_isolated()


if __name__ == '__main__':
    unittest.main()
