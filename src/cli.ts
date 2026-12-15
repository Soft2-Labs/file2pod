#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { type Where, completer, connect, connectionHelp, errorMessage, expandHome, findTargets, kubeconfigSource, spin } from 'k2ools-commons';
import type { Fs } from './fs/fs.ts';

/** Set when bundled for the Linux packages and executables, which have no package.json. */
declare const FILE2POD_VERSION: string | undefined;

const IMAGE = 'ghcr.io/soft2-labs/file2pod';

const USAGE = `file2pod: copy files between your terminal and Kubernetes pods, in two panels

Usage
  file2pod [flags] <query>            local files on the left, the pod on the right
  file2pod [flags] <query> <query>    pod to pod: one pod on each side
  file2pod completion bash|zsh        print shell completion
  file2pod completion kubectl         add pod completion for kubectl file2pod

  <query> is part of a pod name, or deploy/<name> or sts/<name> (one of its pods is used).
  Without -n every namespace is searched. Several matches open a picker.

  Browse both sides like Midnight Commander: F5 copies to the other panel, F6 moves, F3 views,
  F4 edits, F7 makes a directory, F8 deletes, F9 opens another pod (or local files) in a panel.
  Containers without a shell or tar get a helper container (ephemeral) that reaches their files.

Examples
  file2pod api                     local files and the pod whose name contains "api"
  file2pod -n prod deploy/web      a pod of deployment web in namespace prod
  file2pod -c sidecar api          the pod's sidecar container
  file2pod api-0 api-1             pod to pod

Flags
  -n, --namespace <ns>     namespace (default: all)
  -c, --container <name>   container (default: the pod's default container, else its first)
      --context <name>     kubeconfig context to use
      --kubeconfig <path>  kubeconfig file (default: $KUBECONFIG, then ~/.kube/config)
      --helper             always use the helper container, even if the container has tar and a shell
      --image <image>      helper image (default: ${IMAGE}:<file2pod version>)
  -h, --help               show this help
  -v, --version            show the version`;

const { completeWithin, completion } = completer({
  name: 'file2pod',
  flags: ['--namespace', '--container', '--context', '--kubeconfig', '--helper', '--image', '--help', '--version'],
  kinds: ['deploy/', 'sts/'],
});

function version(): string {
  if (typeof FILE2POD_VERSION === 'string') return FILE2POD_VERSION;
  return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
}

/** Connection details, filled in as they become known, for error messages. */
const where: Where = {};
/** Closed on the way out, however file2pod exits: their helper containers exit. */
const opened = new Set<Fs>();
const closeAll = () => Promise.all([...opened].map((fs) => fs.close().catch(() => {})));

async function main() {
  const [command, ...words] = process.argv.slice(2);
  if (command === '__complete') return process.stdout.write(await completeWithin(words));
  if (command === 'completion') return console.log(completion(words[0]));

  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      namespace: { type: 'string', short: 'n' },
      container: { type: 'string', short: 'c' },
      context: { type: 'string' },
      kubeconfig: { type: 'string' },
      helper: { type: 'boolean' },
      image: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.version) return console.log(version());
  if (values.help || positionals.length < 1 || positionals.length > 2) return console.log(USAGE);

  const kubeconfig = values.kubeconfig && expandHome(values.kubeconfig);
  Object.assign(where, { source: kubeconfigSource(kubeconfig), context: values.context });
  const kube = connect({ kubeconfig, context: values.context });
  Object.assign(where, { context: kube.context, server: kube.server });

  const found = await spin(
    `connecting to ${kube.context}`,
    Promise.all(positionals.map(async (query) => ({ query, targets: await findTargets(kube, query, values.namespace) }))),
  );
  for (const { query, targets } of found) {
    if (targets.length) continue;
    const scope = values.namespace ? `namespace "${values.namespace}"` : 'any namespace';
    throw new Error(`nothing matching "${query}" in ${scope} (context ${kube.context})`);
  }

  for (const signal of ['SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void closeAll().finally(() => process.exit(1)));
  process.env.NODE_ENV ??= 'production';
  const [{ createElement }, { render }, { App }] = await Promise.all([import('react'), import('ink'), import('./ui/App.tsx')]);
  const pod = { image: values.image ?? `${IMAGE}:${version()}`, helper: values.helper };
  const props = { kube, found, namespace: values.namespace, container: values.container, pod, onFs: (fs: Fs) => void opened.add(fs) };
  const app = render(createElement(App, props), { alternateScreen: true, exitOnCtrlC: false });
  await app.waitUntilExit();
  if (opened.size) {
    process.stderr.write('file2pod: cleaning up…');
    await closeAll();
    process.stderr.write('\r\x1b[2K');
  }
  process.exit(0);
}

main().catch(async (err) => {
  await closeAll();
  console.error(connectionHelp(err, where, 'file2pod') ?? `file2pod: ${errorMessage(err)}`);
  process.exit(1);
});
