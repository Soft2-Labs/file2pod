import type { V1EphemeralContainer, V1Pod, V1SecurityContext } from '@kubernetes/client-node';
import { Writable } from 'node:stream';
import { type Kube, errorMessage } from 'k2ools-commons';
import { PodFs, type PodRef, exec } from './pod.ts';

const HEARTBEAT_MS = 30_000;
const START_TIMEOUT_MS = 180_000;
const POLL_MS = 1000;
/** Where the helper sees the files of the container it targets (it shares that container's processes). */
export const HELPER_ROOT = '/proc/1/root';
/** Image pull and start-up failures that won't fix themselves while file2pod waits. */
const FATAL_WAITING = new Set(['ErrImagePull', 'ImagePullBackOff', 'InvalidImageName', 'CreateContainerConfigError', 'CreateContainerError', 'RunContainerError']);

export interface OpenOptions {
  /** The helper image, for containers without tar or a shell. */
  image: string;
  /** Always use the helper, even when the container could run the commands itself. */
  helper?: boolean;
  /** Told what is happening while it takes time. */
  progress?: (text: string) => void;
}

/** The container to show: the one asked for, else the pod's default container, else its first. */
export function defaultContainer(pod: V1Pod, asked?: string): string {
  const names = (pod.spec?.containers ?? []).map((c) => c.name);
  if (asked) {
    if (!names.includes(asked)) throw new Error(`pod ${pod.metadata?.name} has no container "${asked}" (it has ${names.join(', ')})`);
    return asked;
  }
  const annotated = pod.metadata?.annotations?.['kubectl.kubernetes.io/default-container'];
  return annotated && names.includes(annotated) ? annotated : names[0]!;
}

/** A user and group, from a container's settings or read from its process. */
export interface Ids {
  uid?: number;
  gid?: number;
}

/**
 * How the helper runs: as the container's user and group (so it may read and write what the container
 * can), from `ids` if given, else the container's security settings or the pod's; root when they don't
 * say (the image's own user, if it has one, is only known once a helper reads it).
 */
export function helperSecurity(pod: V1Pod, container: string, restricted: boolean, ids: Ids = {}): V1SecurityContext {
  const own = pod.spec?.containers.find((c) => c.name === container)?.securityContext;
  const podLevel = pod.spec?.securityContext;
  const runAsUser = ids.uid ?? own?.runAsUser ?? podLevel?.runAsUser;
  const runAsGroup = ids.gid ?? own?.runAsGroup ?? podLevel?.runAsGroup;
  const group = runAsGroup !== undefined ? { runAsGroup } : {};
  if (!restricted) return { runAsUser: runAsUser ?? 0, ...group };
  // What the "restricted" Pod Security Standard requires; without a known user, nobody.
  return {
    runAsUser: runAsUser || 65534,
    ...group,
    runAsNonRoot: true,
    allowPrivilegeEscalation: false,
    capabilities: { drop: ['ALL'] },
    seccompProfile: { type: 'RuntimeDefault' },
  };
}

/** The helper runs, but as a user who may not see the container's files; `ids` are the container's. */
class NoAccess extends Error {
  readonly ids: Ids;
  constructor(message: string, ids: Ids) {
    super(message);
    this.ids = ids;
  }
}

/**
 * Open a container's files. If the container has a shell, tar and stat, commands run in it, as with
 * kubectl cp. Otherwise (distroless, scratch images) a helper container is added to the pod next to
 * it, sharing its processes, and reaches its files through /proc/1/root.
 */
export async function openPod(kube: Kube, target: PodRef, opts: OpenOptions): Promise<PodFs> {
  const progress = opts.progress ?? (() => {});
  const pod = await kube.core.readNamespacedPod({ namespace: target.namespace, name: target.pod });
  const workingDir = pod.spec?.containers.find((c) => c.name === target.container)?.workingDir;
  if (!opts.helper) {
    progress(`looking at container ${target.container}`);
    const { missing, cwd } = await PodFs.probe(kube, target);
    if (!missing.length) return new PodFs(kube, target, { home: workingDir ?? cwd });
    progress(`container ${target.container} has no ${missing.join(', ')}: adding a helper container`);
  }
  let helper: Awaited<ReturnType<typeof startHelper>>;
  try {
    helper = await startHelper(kube, pod, target, opts.image, progress);
  } catch (err) {
    // The image's own user, which the pod's spec doesn't say: one more helper, as that user.
    if (!(err instanceof NoAccess) || err.ids.uid === undefined) throw err;
    progress(`container ${target.container} runs as user ${err.ids.uid}: adding a helper as that user`);
    helper = await startHelper(kube, pod, target, opts.image, progress, err.ids);
  }
  return new PodFs(kube, target, { runner: helper.ref, root: HELPER_ROOT, home: workingDir ?? '/', onClose: helper.stop });
}

const uniqueName = () => `file2pod-${Math.random().toString(36).slice(2, 7)}`;

/** Add the helper as an ephemeral container targeting the container, wait for it, and check it can see the files. */
async function startHelper(kube: Kube, pod: V1Pod, target: PodRef, image: string, progress: (text: string) => void, ids?: Ids) {
  const name = uniqueName();
  const ref: PodRef = { namespace: target.namespace, pod: target.pod, container: name };
  const container = (restricted: boolean): V1EphemeralContainer => {
    return {
      name,
      image,
      imagePullPolicy: 'IfNotPresent',
      command: ['file2pod-idle'],
      targetContainerName: target.container,
      terminationMessagePolicy: 'FallbackToLogsOnError',
      securityContext: helperSecurity(pod, target.container, restricted, ids),
    };
  };
  progress(`adding helper container ${name} to pod ${target.pod}`);
  try {
    await addEphemeral(kube, target.namespace, target.pod, container(false));
  } catch (err) {
    if (!/violates PodSecurity/i.test(errorMessage(err))) throw explain(err);
    progress('the namespace enforces the restricted Pod Security Standard: retrying with its settings');
    await addEphemeral(kube, target.namespace, target.pod, container(true)).catch((e) => {
      throw explain(e);
    });
  }
  let heartbeat: NodeJS.Timeout | undefined;
  const stop = async () => {
    clearInterval(heartbeat);
    await Promise.race([exec(kube, ref, ['touch', '/tmp/file2pod-stop']).catch(() => {}), new Promise((r) => setTimeout(r, 5000).unref())]);
  };
  try {
    await waitRunning(kube, ref, image, progress);
    // The helper sees the container's files only if it may: as the same user (root isn't enough).
    let out = '';
    const stdout = new Writable({ write: (chunk: Buffer, _e, done) => ((out += chunk.toString('utf8')), done()) });
    const script = `ls ${HELPER_ROOT}/ >/dev/null 2>&1 || { sed -n 's/^\\([UG]\\)id:[[:space:]]*\\([0-9]*\\).*/\\1 \\2/p' /proc/1/status; echo "I $(id -u)"; exit 1; }`;
    if ((await exec(kube, ref, ['sh', '-c', script], { stdout })).code !== 0) {
      // "U <uid>", "G <gid>": the container's; "I <uid>": the helper's.
      const id = (tag: string) => {
        const m = new RegExp(`^${tag} (\\d+)$`, 'm').exec(out);
        return m ? Number(m[1]) : undefined;
      };
      const [uid, gid] = [id('U'), id('G')];
      const theirs: Ids = { ...(uid !== undefined ? { uid } : {}), ...(gid !== undefined ? { gid } : {}) };
      throw new NoAccess(`the helper container (user ${id('I') ?? '?'}) may not read the files of container ${target.container} (user ${uid ?? '?'})`, theirs);
    }
  } catch (err) {
    await stop();
    throw err;
  }
  heartbeat = setInterval(() => void exec(kube, ref, ['touch', '/tmp/file2pod-alive']).catch(() => {}), HEARTBEAT_MS);
  return { ref, stop };
}
async function waitRunning(kube: Kube, ref: PodRef, image: string, progress: (text: string) => void) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const pod = await kube.core.readNamespacedPod({ namespace: ref.namespace, name: ref.pod });
    const state = pod.status?.ephemeralContainerStatuses?.find((s) => s.name === ref.container)?.state;
    if (state?.running) return;
    if (state?.terminated) throw new Error(`the helper container stopped: ${state.terminated.reason ?? ''} ${state.terminated.message ?? ''}`.trim());
    const waiting = state?.waiting;
    if (waiting?.reason && FATAL_WAITING.has(waiting.reason)) {
      throw new Error(`can't start the helper container (${waiting.reason}): ${waiting.message ?? ''}\nfile2pod needs ${image}: allow pulls from ghcr.io, or mirror it and pass --image`);
    }
    progress(`starting the helper container${waiting?.reason ? ` (${waiting.reason})` : ''}`);
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`the helper container didn't start within ${START_TIMEOUT_MS / 1000}s`);
}

/** Add an ephemeral container, reading the pod again if it changed in between. */
async function addEphemeral(kube: Kube, namespace: string, name: string, container: V1EphemeralContainer) {
  for (let attempt = 0; ; attempt++) {
    const pod = await kube.core.readNamespacedPod({ namespace, name });
    pod.spec!.ephemeralContainers = [...(pod.spec!.ephemeralContainers ?? []), container];
    try {
      await kube.core.replaceNamespacedPodEphemeralcontainers({ namespace, name, body: pod });
      return;
    } catch (err) {
      if ((err as { code?: number }).code !== 409 || attempt >= 2) throw err;
    }
  }
}

/** Say what to do about the errors people actually hit. */
function explain(err: unknown): Error {
  const code = (err as { code?: number }).code;
  const msg = errorMessage(err);
  if (code === 403) return new Error(`not allowed: ${msg}\nthe helper container needs update on pods/ephemeralcontainers and create on pods/exec in this namespace`);
  if (code === 404) return new Error(`the pod is gone, or this cluster doesn't support ephemeral containers: ${msg}`);
  return err instanceof Error ? err : new Error(msg);
}
