// Write the Krew plugin manifest for a release, for the Soft2-Labs/krew-index custom index:
//   node scripts/krew.ts <tag> <dir>     e.g. node scripts/krew.ts v1.2.3 build/bin > plugins/file2pod.yaml
// <dir> holds the release's .sha256 files (see compile.ts); every archive found there becomes a platform.
import { existsSync, readFileSync } from 'node:fs';

const [tag, dir] = process.argv.slice(2);
if (!/^v\d/.test(tag ?? '') || !dir) throw new Error('usage: node scripts/krew.ts <tag> <dir>');
const version = tag.slice(1);

const PLATFORMS: Record<string, { os: string; arch: string }> = {
  'linux-x64': { os: 'linux', arch: 'amd64' },
  'linux-arm64': { os: 'linux', arch: 'arm64' },
  'darwin-x64': { os: 'darwin', arch: 'amd64' },
  'darwin-arm64': { os: 'darwin', arch: 'arm64' },
  'windows-x64': { os: 'windows', arch: 'amd64' },
};

const platforms = Object.entries(PLATFORMS).flatMap(([target, { os, arch }]) => {
  const name = `file2pod-${version}-${target}`;
  const archive = `${name}.${os === 'windows' ? 'zip' : 'tar.gz'}`;
  const sumFile = `${dir}/${archive}.sha256`;
  if (!existsSync(sumFile)) return [];
  const sha256 = readFileSync(sumFile, 'utf8').split(/\s/)[0];
  const exe = os === 'windows' ? 'file2pod.exe' : 'file2pod';
  return [
    `  - selector:
      matchLabels:
        os: ${os}
        arch: ${arch}
    uri: https://github.com/Soft2-Labs/file2pod/releases/download/${tag}/${archive}
    sha256: ${sha256}
    files:
    - from: ${name}/${exe}
      to: .
    - from: ${name}/LICENSE
      to: .
    bin: ${exe}`,
  ];
});
if (!platforms.length) throw new Error(`no file2pod-${version}-*.sha256 files in ${dir}`);

console.log(`apiVersion: krew.googlecontainertools.github.com/v1alpha2
kind: Plugin
metadata:
  name: file2pod
spec:
  version: ${tag}
  homepage: https://file2pod.soft2.ai
  shortDescription: Copy files to, from and between pods in two panels
  description: |
    file2pod shows your local files and a pod's files side by side, like
    Midnight Commander: browse both, then copy, move, rename, delete, view
    or edit files, or open a second pod for pod-to-pod copies. Containers
    without a shell or tar (distroless, scratch) get an ephemeral helper
    container that reaches their files.
  platforms:
${platforms.join('\n')}`);
