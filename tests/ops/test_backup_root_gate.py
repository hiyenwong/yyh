"""Isolated regression tests for BACKUP_ROOT boundary gates in deploy.sh and bootstrap.sh."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
OLD_SHA = '1' * 40
DUMMY_SHA256 = 'a' * 64
SECRET_SENTINEL = 'super-secret-do-not-leak-0123456789abcdef'

REAL_PNPM = shutil.which('pnpm')
REAL_RSYNC = shutil.which('rsync')
REAL_READLINK = shutil.which('readlink')
REAL_PYTHON = sys.executable
REAL_NODE24 = (
    subprocess.check_output(
        [REAL_PNPM, 'exec', 'node', '-p', 'process.execPath'],
        cwd=str(ROOT),
        text=True,
    ).strip()
    if REAL_PNPM
    else shutil.which('node')
)


def _clean_base_env(extra_path, calls_path):
    env = dict(os.environ)
    for key in (
        'BACKUP_ROOT',
        'ENV_FILE',
        'APP_ROOT',
        'DATABASE_URL',
        'MEDIA_DIR',
        'SITE_URL',
        'BASE_PATH',
        'PAYLOAD_SECRET',
        'PREVIEW_SECRET',
        'APP_ENV',
        'CONTENT_SOURCE',
        'ALLOW_REAL_RSYNC',
        'FAIL_READLINK_TARGET',
        'TEST_MODE',
    ):
        env.pop(key, None)
    env['PATH'] = str(extra_path) + os.pathsep + env.get('PATH', '')
    env['CALLS'] = str(calls_path)
    return env


def _write_exe(directory, name, body):
    path = directory / name
    path.write_text('#!/bin/bash\n' + body + '\n')
    path.chmod(0o755)
    return path


class DeployBackupRootGateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.base_real = self.base.resolve()
        self.app_root = self.base / 'app'
        self.app_root_real = self.app_root.resolve()
        self.repo = self.app_root / 'repo'
        self.repo_scripts = self.repo / 'scripts'
        self.repo_scripts.mkdir(parents=True)
        shutil.copy2(ROOT / 'scripts/deploy.sh', self.repo_scripts / 'deploy.sh')
        (self.repo_scripts / 'deploy.sh').chmod(0o755)
        (self.repo / 'package.json').write_text('{"name":"fixture"}\n')

        (self.app_root / 'releases' / OLD_SHA).mkdir(parents=True)
        (self.app_root / 'releases' / 'foo').mkdir(parents=True)
        (self.app_root / 'current').symlink_to(f'releases/{OLD_SHA}')
        (self.app_root / 'data' / 'media').mkdir(parents=True)
        (self.app_root / 'data' / 'yyh.db').write_text('db')
        (self.app_root / 'repo' / 'sub').mkdir(parents=True)
        (self.app_root / 'releases' / OLD_SHA / 'sub').mkdir(parents=True)

        self.app_link = self.base / 'app-link'
        self.app_link.symlink_to(self.app_root)

        self.artifact = self.base / 'artifact.tar.gz'
        self.artifact.write_bytes(b'dummy-tar')
        self.manifest = self.base / 'manifest.json'
        self.manifest.write_text('{}')

        self.bin = self.base / 'bin'
        self.bin.mkdir()
        self.calls = self.base / 'calls'

        _write_exe(
            self.bin,
            'pnpm',
            f'''set -euo pipefail
if [[ "${{1:-}}" == exec && "${{2:-}}" == node ]]; then
  shift 2
  if [[ "${{TEST_MODE:-}}" == "propagate" && "${{1:-}}" == *"deploy-artifact.ts" && "${{2:-}}" == "verify" ]]; then
    exit 0
  fi
  exec "{REAL_NODE24}" "$@"
elif [[ "${{1:-}}" == install ]]; then
  echo "pnpm:install" >> "$CALLS"
  if [[ "${{TEST_MODE:-}}" == "propagate" ]]; then
    exit 0
  fi
  exit 43
elif [[ "${{1:-}}" == archive:backup && "${{2:-}}" == create ]]; then
  echo "backup:${{3:-}}" >> "$CALLS"
  exit 44
else
  echo "pnpm:$*" >> "$CALLS"
  exit 97
fi''',
        )
        _write_exe(
            self.bin,
            'git',
            f'''set -euo pipefail
case "${{1:-}} ${{2:-}}" in
  "rev-parse --is-inside-work-tree") echo "true" ;;
  "rev-parse HEAD") echo "{OLD_SHA}" ;;
  "status --porcelain") exit 0 ;;
  "fetch origin") echo "git:fetch" >> "$CALLS"; exit 42 ;;
  *) echo "git:$*" >> "$CALLS"; exit 98 ;;
esac''',
        )
        _write_exe(
            self.bin,
            'rsync',
            f'''set -euo pipefail
if [[ "${{ALLOW_REAL_RSYNC:-0}}" == "1" ]]; then
  exec "{REAL_RSYNC}" "$@"
fi
echo "rsync:$*" >> "$CALLS"
exit 99''',
        )
        _write_exe(self.bin, 'curl', 'echo "curl:$*" >> "$CALLS"; exit 96')
        _write_exe(self.bin, 'systemctl', 'echo "systemctl:$*" >> "$CALLS"; exit 95')
        _write_exe(self.bin, 'pm2', 'echo "pm2:$*" >> "$CALLS"; exit 94')

    def run_deploy(self, extra_env=None, extra_args=None, use_ref=True, bin_dir=None, app_root=None):
        env = _clean_base_env(bin_dir or self.bin, self.calls)
        env.update(
            {
                'APP_ROOT': str(app_root or self.app_root),
                'APP_ENV': 'production',
                'CONTENT_SOURCE': 'payload',
                'DATABASE_URL': f'file:{self.app_root}/data/yyh.db',
                'MEDIA_DIR': f'{self.app_root}/data/media',
                'SITE_URL': 'https://example.test',
                'PAYLOAD_SECRET': 'test-payload-secret-0123456789abcdef',
                'PREVIEW_SECRET': 'test-preview-secret-fedcba9876543210',
                'SERVICE_MANAGER': 'none',
            }
        )
        if extra_env:
            env.update(extra_env)
        args = [
            '/bin/bash',
            str(self.repo_scripts / 'deploy.sh'),
            '--artifact',
            str(self.artifact),
            '--artifact-manifest',
            str(self.manifest),
            '--artifact-sha256',
            DUMMY_SHA256,
        ]
        if use_ref:
            args.extend(['--ref', OLD_SHA])
        if extra_args:
            args.extend(extra_args)
        return subprocess.run(args, cwd=str(self.repo), env=env, text=True, capture_output=True)

    def assert_blocked_preflight(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse(self.calls.exists(), self.calls.read_text() if self.calls.exists() else '')
        self.assertIn('BACKUP_ROOT', result.stderr)
        self.assertIn(f'{self.app_root_real}/data/backups', result.stderr)
        self.assertNotIn(SECRET_SENTINEL, result.stdout + result.stderr)

    def assert_passed_preflight(self, result):
        self.assertEqual(result.returncode, 42, result.stdout + result.stderr)
        self.assertTrue(self.calls.exists())
        self.assertEqual(self.calls.read_text().strip(), 'git:fetch')

    def test_rejects_relative_paths_in_env_and_dotenv_even_with_skip_backup(self):
        env_file = self.app_root / '.env'
        for rel in ('./data/backups', 'data/backups'):
            with self.subTest(source='env', rel=rel):
                res = self.run_deploy({'BACKUP_ROOT': rel}, ['--skip-backup'])
                self.assert_blocked_preflight(res)
                self.assertIn('relative', res.stderr)
            with self.subTest(source='dotenv', rel=rel):
                env_file.write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={rel}\n')
                res = self.run_deploy(extra_args=['--skip-backup'])
                self.assert_blocked_preflight(res)
                self.assertIn('relative', res.stderr)

    def test_rejects_direct_and_nested_forbidden_paths_even_with_skip_backup(self):
        cases = [
            self.app_root / 'repo',
            self.app_root / 'repo' / '',
            self.app_root / 'repo/data/backups',
            self.app_root / 'releases',
            self.app_root / 'releases/abc/backups',
            self.app_root / 'current',
            self.app_root / 'current/backups',
        ]
        # Include trailing slash explicitly on repo.
        raw_cases = [str(p) for p in cases] + [f'{self.app_root}/repo/']
        for candidate in raw_cases:
            with self.subTest(candidate=candidate):
                res = self.run_deploy({'BACKUP_ROOT': candidate}, ['--skip-backup'])
                self.assert_blocked_preflight(res)
                self.assertIn('repo/releases/current', res.stderr)

    def test_rejects_symlinked_app_root_current_path(self):
        res = self.run_deploy(
            {'BACKUP_ROOT': str(self.app_link / 'current/backups')},
            ['--skip-backup'],
            app_root=self.app_link,
        )
        self.assert_blocked_preflight(res)
        self.assertIn('repo/releases/current', res.stderr)

    def test_rejects_symlinks_pointing_inside_forbidden_dirs_including_missing_leaves(self):
        targets = {
            'repo': self.app_root / 'repo',
            'repo-sub': self.app_root / 'repo/sub',
            'releases-foo': self.app_root / 'releases/foo',
            'current-sub': self.app_root / 'current/sub',
        }
        ext_links = self.base / 'ext-links'
        ext_links.mkdir()
        data_links = self.app_root / 'data/links'
        data_links.mkdir()

        for label, target in targets.items():
            for parent_name, parent_dir in (('outside', ext_links), ('data', data_links)):
                link = parent_dir / f'sneaky-{label}'
                link.symlink_to(target)
                for candidate in (link, link / 'nested/dir'):
                    with self.subTest(parent=parent_name, label=label, candidate=str(candidate)):
                        res = self.run_deploy({'BACKUP_ROOT': str(candidate)}, ['--skip-backup'])
                        self.assert_blocked_preflight(res)
                        self.assertIn('repo/releases/current', res.stderr)

    def test_fails_closed_when_readlink_f_returns_empty_for_backup_root(self):
        target_backup = str(self.base / 'unresolvable-backups')
        shim = self.base / 'shim-bin'
        shim.mkdir()
        for entry in self.bin.iterdir():
            (shim / entry.name).symlink_to(entry)
        _write_exe(
            shim,
            'readlink',
            f'''if [[ " $* " == *" -m "* ]]; then
  exit 1
fi
exec "{REAL_READLINK}" "$@"''',
        )
        _write_exe(
            shim,
            'python3',
            f'''if [[ "${{1:-}}" == "-c" && "${{3:-}}" == "${{FAIL_READLINK_TARGET:-}}" ]]; then
  exit 0
fi
exec "{REAL_PYTHON}" "$@"''',
        )
        res = self.run_deploy(
            {'BACKUP_ROOT': target_backup, 'FAIL_READLINK_TARGET': target_backup},
            ['--skip-backup'],
            bin_dir=shim,
        )
        self.assert_blocked_preflight(res)
        self.assertIn('could not be resolved', res.stderr)

    def test_allows_unset_empty_data_siblings_and_external_paths(self):
        env_file = self.app_root / '.env'
        with self.subTest(case='unset'):
            self.assert_passed_preflight(self.run_deploy())
        self.calls.unlink()

        with self.subTest(case='empty-dotenv'):
            env_file.write_text('BACKUP_ROOT=""\n')
            self.assert_passed_preflight(self.run_deploy())
        self.calls.unlink()
        env_file.unlink()

        allowed = [
            self.app_root / 'data/backups',
            self.app_root / 'backups',
            self.app_root / 'repo-backups',
            self.app_root / 'releases-archive',
            self.app_root / 'current-backups',
            self.base / 'external-backups/yyh',
        ]
        for path in allowed:
            with self.subTest(path=str(path)):
                if self.calls.exists():
                    self.calls.unlink()
                self.assert_passed_preflight(self.run_deploy({'BACKUP_ROOT': str(path)}))

    def test_propagates_validated_backup_path_to_archive_backup_create(self):
        external = self.base / 'external-backups/yyh'
        for label, extra_env, expected_prefix in (
            ('default', {}, f'{self.app_root_real}/data/backups/pre-deploy-'),
            ('external', {'BACKUP_ROOT': str(external)}, f'{external}/pre-deploy-'),
        ):
            with self.subTest(label=label):
                if self.calls.exists():
                    self.calls.unlink()
                env = {'TEST_MODE': 'propagate', 'ALLOW_REAL_RSYNC': '1', **extra_env}
                res = self.run_deploy(env, use_ref=False)
                self.assertEqual(res.returncode, 44, res.stdout + res.stderr)
                lines = self.calls.read_text().splitlines()
                backup_lines = [line for line in lines if line.startswith('backup:')]
                self.assertEqual(len(backup_lines), 1, lines)
                self.assertTrue(backup_lines[0].startswith(f'backup:{expected_prefix}'), backup_lines[0])


class BootstrapBackupRootGateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.target = self.base / 'sandbox'
        self.target.mkdir()
        self.target_real = self.target.resolve()
        self.target_link = self.base / 'sandbox-link'
        self.target_link.symlink_to(self.target)

        (self.target / 'scripts').mkdir()
        (self.target / 'scripts/deploy.sh').write_text('# legacy\n')
        (self.target / 'scripts/deploy.sh').chmod(0o755)
        (self.target / '.next').mkdir()
        (self.target / '.next/BUILD_ID').write_text('running-build')
        (self.target / '.env').write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\n')
        (self.target / 'data').mkdir()
        (self.target / 'data/state').write_text('shared')

        self.bin = self.base / 'bin'
        self.bin.mkdir()
        self.calls = self.base / 'calls'
        _write_exe(self.bin, 'systemctl', 'echo systemctl >> "$CALLS"; exit 99')
        _write_exe(
            self.bin,
            'cp',
            'case "$*" in *"/etc/systemd/system/"*) echo host-write >> "$CALLS"; exit 99;; esac\nexec '
            + shutil.which('cp')
            + ' "$@"',
        )
        for args in [
            ('init', '-q'),
            ('add', 'scripts'),
            ('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture'),
        ]:
            subprocess.run(['git', '-C', str(self.target), *args], check=True, capture_output=True)

    def run_bootstrap(self, extra_env=None, extra_args=None, target=None, bin_dir=None):
        env = _clean_base_env(bin_dir or self.bin, self.calls)
        if extra_env:
            env.update(extra_env)
        args = ['/bin/bash', str(ROOT / 'scripts/bootstrap.sh'), '--target', str(target or self.target)]
        if extra_args:
            args.extend(extra_args)
        return subprocess.run(args, env=env, text=True, capture_output=True)

    def assert_no_mutation(self, result):
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('BACKUP_ROOT', result.stderr)
        self.assertFalse(self.calls.exists(), self.calls.read_text() if self.calls.exists() else '')
        for name in ('bootstrap-backup', 'repo', 'releases', 'current'):
            self.assertFalse((self.target / name).exists(), f'{name} should not exist')
        self.assertEqual((self.target / 'data/state').read_text(), 'shared')
        self.assertNotIn(SECRET_SENTINEL, result.stdout + result.stderr)

    def test_rejects_relative_paths_across_env_dotenv_quoting_and_dry_run(self):
        env_file = self.target / '.env'
        dotenv_cases = [
            'BACKUP_ROOT=./data/backups\n',
            'BACKUP_ROOT=data/backups\n',
            'export BACKUP_ROOT="./data/backups"\n',
            "BACKUP_ROOT='./data/backups'\n",
            'BACKUP_ROOT=/var/backups/yyh\nBACKUP_ROOT=./data/backups\n',
        ]
        for content in dotenv_cases:
            with self.subTest(dotenv=content.strip()):
                env_file.write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\n' + content)
                self.assert_no_mutation(self.run_bootstrap())
                self.assert_no_mutation(self.run_bootstrap(extra_args=['--dry-run']))

        env_file.write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.base}/external-backups\n')
        for rel in ('./data/backups', 'data/backups'):
            with self.subTest(process_env=rel):
                self.assert_no_mutation(self.run_bootstrap({'BACKUP_ROOT': rel}))
                self.assert_no_mutation(self.run_bootstrap({'BACKUP_ROOT': rel}, ['--dry-run']))

    def test_rejects_forbidden_direct_nested_and_symlinked_target_paths(self):
        direct_cases = [
            self.target / 'repo',
            self.target / 'repo/data/backups',
            self.target / 'releases',
            self.target / 'releases/abc/backups',
            self.target / 'current',
            self.target / 'current/backups',
        ]
        for candidate in direct_cases:
            with self.subTest(target='canonical', candidate=str(candidate)):
                self.assert_no_mutation(self.run_bootstrap({'BACKUP_ROOT': str(candidate)}))

        symlink_target_cases = [
            self.target_link / 'repo',
            self.target_real / 'repo/data/backups',
            self.target_link / 'current/backups',
            self.target_real / 'releases/abc/backups',
        ]
        for candidate in symlink_target_cases:
            with self.subTest(target='symlink', candidate=str(candidate)):
                self.assert_no_mutation(
                    self.run_bootstrap({'BACKUP_ROOT': str(candidate)}, target=self.target_link)
                )

    def test_rejects_symlinks_pointing_into_forbidden_dirs_including_missing_leaves(self):
        targets = {
            'repo': self.target / 'repo',
            'repo-sub': self.target / 'repo/sub',
            'releases-foo': self.target / 'releases/foo',
            'current-sub': self.target / 'current/sub',
        }
        ext_links = self.base / 'ext-links'
        ext_links.mkdir()
        data_links = self.target / 'data/links'
        data_links.mkdir()

        for label, dest in targets.items():
            for parent_name, parent_dir in (('outside', ext_links), ('data', data_links)):
                link = parent_dir / f'sneaky-{label}'
                link.symlink_to(dest)
                for candidate in (link, link / 'nested/dir'):
                    with self.subTest(parent=parent_name, label=label, candidate=str(candidate)):
                        self.assert_no_mutation(self.run_bootstrap({'BACKUP_ROOT': str(candidate)}))

    def test_dotenv_parser_does_not_execute_shell_and_fails_closed_on_empty_readlink(self):
        env_file = self.target / '.env'
        sentinel = self.base / 'pwned'
        for payload in (f'$(touch {sentinel})', f'`touch {sentinel}`'):
            with self.subTest(payload=payload):
                env_file.write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={payload}\n')
                res = self.run_bootstrap()
                self.assert_no_mutation(res)
                self.assertFalse(sentinel.exists())

        unresolvable = str(self.base / 'unresolvable-backups')
        shim = self.base / 'shim-bin'
        shim.mkdir()
        for entry in self.bin.iterdir():
            (shim / entry.name).symlink_to(entry)
        _write_exe(
            shim,
            'readlink',
            f'''if [[ " $* " == *" -m "* ]]; then
  exit 1
fi
exec "{REAL_READLINK}" "$@"''',
        )
        _write_exe(
            shim,
            'python3',
            f'''if [[ "${{1:-}}" == "-c" && "${{3:-}}" == "${{FAIL_READLINK_TARGET:-}}" ]]; then
  exit 0
fi
exec "{REAL_PYTHON}" "$@"''',
        )
        env_file.write_text(f'PAYLOAD_SECRET={SECRET_SENTINEL}\n')
        res = self.run_bootstrap(
            {'BACKUP_ROOT': unresolvable, 'FAIL_READLINK_TARGET': unresolvable},
            bin_dir=shim,
        )
        self.assert_no_mutation(res)
        self.assertIn('could not be resolved', res.stderr)

    def test_allows_valid_paths_and_dotenv_precedence(self):
        external = self.base / 'external-backups/yyh'
        custom_env = self.base / 'custom.env'
        cases = [
            ('omitted', f'PAYLOAD_SECRET={SECRET_SENTINEL}\n', None, {}),
            ('commented', f'PAYLOAD_SECRET={SECRET_SENTINEL}\n# BACKUP_ROOT=./bad\n', None, {}),
            ('cleared-last-line', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT=./bad\nBACKUP_ROOT=\n', None, {}),
            ('explicit-data', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.target}/data/backups\n', None, {}),
            ('sibling-backups', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.target}/backups\n', None, {}),
            ('prefix-repo', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.target}/repo-backups\n', None, {}),
            ('prefix-releases', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.target}/releases-archive\n', None, {}),
            ('prefix-current', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT={self.target}/current-backups\n', None, {}),
            ('external-export-comment', f'PAYLOAD_SECRET={SECRET_SENTINEL}\r\nexport BACKUP_ROOT="{external}" # note\r\n', None, {}),
            ('external-single-quoted', f"PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT='{external}'\n", None, {}),
            ('last-line-wins-good', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT=./bad\nBACKUP_ROOT={external}\n', None, {}),
            ('prod-overrides-env', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT=./bad\n', f'BACKUP_ROOT={external}\n', {}),
            ('env-file-overrides-prod', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT=./bad\n', 'BACKUP_ROOT=./also-bad\n', {'ENV_FILE': str(custom_env)}),
            ('process-env-overrides-dotenv', f'PAYLOAD_SECRET={SECRET_SENTINEL}\nBACKUP_ROOT=./bad\n', None, {'BACKUP_ROOT': str(external)}),
        ]
        custom_env.write_text(f'BACKUP_ROOT={external}\n')
        for label, dot_env, prod_env, extra_env in cases:
            with self.subTest(label=label):
                # Re-create a fresh isolated sandbox per positive case.
                case_dir = Path(tempfile.mkdtemp(dir=self.base))
                case_target = case_dir / 'sandbox'
                case_target.mkdir()
                (case_target / 'scripts').mkdir()
                (case_target / 'scripts/deploy.sh').write_text('# legacy\n')
                (case_target / 'scripts/deploy.sh').chmod(0o755)
                (case_target / '.next').mkdir()
                (case_target / '.next/BUILD_ID').write_text('running-build')
                (case_target / 'data').mkdir()
                (case_target / 'data/state').write_text('shared')
                (case_target / '.env').write_text(
                    dot_env.replace(str(self.target), str(case_target))
                )
                if prod_env is not None:
                    (case_target / '.env.production').write_text(prod_env)
                for args in [
                    ('init', '-q'),
                    ('add', 'scripts'),
                    ('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture'),
                ]:
                    subprocess.run(['git', '-C', str(case_target), *args], check=True, capture_output=True)
                res = self.run_bootstrap(extra_env=extra_env, target=case_target)
                self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
                self.assertTrue((case_target / 'current').is_symlink())
                self.assertFalse(self.calls.exists())
                self.assertNotIn(SECRET_SENTINEL, res.stdout + res.stderr)


if __name__ == '__main__':
    unittest.main()
