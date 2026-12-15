import { Component, signal } from '@angular/core';
import pkg from '../../../package.json';

const repo = 'https://github.com/Soft2-Labs/file2pod';
const pages = 'https://file2pod.soft2.ai';

interface Install {
  id: string;
  label: string;
  note: string;
  /** Optional link at the end of the note. */
  link?: { text: string; href: string };
  command: string;
}

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  protected readonly version = pkg.version;
  protected readonly description = pkg.description;
  protected readonly repo = repo;

  protected readonly installs: Install[] = [
    {
      id: 'krew',
      label: 'krew',
      note: 'kubectl plugin · Linux, macOS, Windows',
      command: ['kubectl krew index add soft2 https://github.com/Soft2-Labs/krew-index.git', 'kubectl krew install soft2/file2pod'].join('\n'),
    },
    { id: 'npm', label: 'npm', note: 'Needs Node.js 22 or newer', command: 'npm install -g @soft2labs/file2pod' },
    {
      id: 'apt',
      label: 'apt',
      note: 'Debian, Ubuntu · includes its own Node.js',
      command: [
        'sudo install -d -m 0755 /etc/apt/keyrings',
        `curl -fsSL ${pages}/gpg.key | sudo gpg --dearmor -o /etc/apt/keyrings/file2pod.gpg`,
        `echo "deb [signed-by=/etc/apt/keyrings/file2pod.gpg] ${pages}/deb ./" | sudo tee /etc/apt/sources.list.d/file2pod.list`,
        'sudo apt update && sudo apt install file2pod',
      ].join('\n'),
    },
    {
      id: 'dnf',
      label: 'dnf',
      note: 'Fedora, RHEL, Rocky, AlmaLinux · includes its own Node.js',
      command: [`sudo curl -fsSLo /etc/yum.repos.d/file2pod.repo ${pages}/file2pod.repo`, 'sudo dnf install file2pod'].join(
        '\n',
      ),
    },
    {
      id: 'download',
      label: 'download',
      note: 'Linux, macOS · nothing else to install ·',
      link: { text: 'Windows and all files', href: `${repo}/releases/latest` },
      // Picks the archive for this system: linux or darwin, x64 or arm64.
      command: [
        `v=${pkg.version}; t=$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')`,
        `curl -fsSL ${repo}/releases/download/v$v/file2pod-$v-$t.tar.gz | tar -xz`,
        'sudo install file2pod-$v-$t/file2pod /usr/local/bin/',
      ].join('\n'),
    },
  ];

  protected readonly features = [
    { title: 'Like Midnight Commander', text: 'Your files on one side, the pod’s on the other: F5 copies, F6 moves, F3 views, F4 edits, F8 deletes.' },
    { title: 'Pod to pod', text: 'Open a second pod in a panel and copy straight across, streamed: nothing lands on your disk.' },
    { title: 'Any image', text: 'No tar or shell in the container? An ephemeral helper reaches its files, then leaves with you.' },
  ];

  protected readonly selected = signal(this.installs[0]);
  protected readonly copied = signal(false);
  private copyTimer?: ReturnType<typeof setTimeout>;

  protected select(install: Install): void {
    this.selected.set(install);
    this.copied.set(false);
  }

  protected async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.selected().command);
    this.copied.set(true);
    clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => this.copied.set(false), 1600);
  }
}
