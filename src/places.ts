import { type Kube, type Target, findTargets, podHealthy, podStatus } from 'k2ools-commons';
import type { Fs } from './fs/fs.ts';
import { LocalFs } from './fs/local.ts';
import { type OpenOptions, defaultContainer, openPod } from './fs/open.ts';
import { PodFs } from './fs/pod.ts';
import type { Place } from './ui/model.ts';

/** How pods are opened: the helper image, and whether to always use it. */
export type PodOptions = Omit<OpenOptions, 'progress'>;

export const localPlace = (dir?: string): Place => ({ label: 'local', open: async () => new LocalFs(dir) });

/** A pod's container; without `container`, the pod's default one. */
export function podPlace(kube: Kube, namespace: string, pod: string, opts: PodOptions, container?: string, detail?: string): Place {
  return {
    label: `pod ${namespace}/${pod}${container ? ` · ${container}` : ''}`,
    ...(detail ? { detail } : {}),
    open: async (progress) => {
      const spec = await kube.core.readNamespacedPod({ namespace, name: pod });
      return openPod(kube, { namespace, pod, container: defaultContainer(spec, container) }, { ...opts, progress });
    },
  };
}

/** A pod of a workload to open: a healthy one if there is one. */
export async function resolvePod(kube: Kube, target: Target): Promise<string> {
  if (target.kind === 'pod') return target.name;
  const pods = (await kube.core.listNamespacedPod({ namespace: target.namespace, labelSelector: target.selector })).items;
  const pod = pods.find(podHealthy) ?? pods.find((p) => p.status?.phase === 'Running');
  if (!pod) throw new Error(`${target.kind} ${target.name} has no running pod`);
  return pod.metadata!.name!;
}

/** A pod or workload found by a query, as a place. */
export function targetPlace(kube: Kube, target: Target, opts: PodOptions, container?: string): Place {
  if (target.kind === 'pod') return podPlace(kube, target.namespace, target.name, opts, container, target.status);
  const kind = target.kind === 'deployment' ? 'deploy' : 'sts';
  return {
    label: `${kind} ${target.namespace}/${target.name}`,
    detail: target.status,
    open: async (progress) => {
      progress(`finding a pod of ${target.kind} ${target.name}`);
      return podPlace(kube, target.namespace, await resolvePod(kube, target), opts, container).open(progress);
    },
  };
}

/**
 * What the open dialog offers for a panel showing `fs`: with no query, local files and the other
 * containers of the panel's pod; with one, the pods and workloads whose name contains it.
 */
export async function choices(kube: Kube, fs: Fs | undefined, query: string, opts: PodOptions, namespace?: string): Promise<Place[]> {
  if (query.trim()) return (await findTargets(kube, query.trim(), namespace)).map((t) => targetPlace(kube, t, opts));
  const places = fs instanceof LocalFs ? [] : [localPlace()];
  if (fs instanceof PodFs) {
    const { namespace: ns, pod, container } = fs.target;
    const spec = await kube.core.readNamespacedPod({ namespace: ns, name: pod }).catch(() => undefined);
    for (const c of spec?.spec?.containers ?? []) {
      if (c.name !== container) places.push(podPlace(kube, ns, pod, opts, c.name, spec ? `another container of this pod · ${podStatus(spec)}` : undefined));
    }
  }
  return places;
}
