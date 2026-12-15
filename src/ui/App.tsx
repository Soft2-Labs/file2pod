import { useState } from 'react';
import type { Kube, Target } from 'k2ools-commons';
import { Picker } from 'k2ools-commons/ui';
import type { Fs } from '../fs/fs.ts';
import { type PodOptions, choices, localPlace, targetPlace } from '../places.ts';
import { Commander } from './Commander.tsx';
import type { Place } from './model.ts';

interface Props {
  kube: Kube;
  /** The queries given, each with what it matched: one pod for local ↔ pod, two for pod ↔ pod. */
  found: { query: string; targets: Target[] }[];
  namespace?: string;
  container?: string;
  pod: PodOptions;
  onFs: (fs: Fs) => void;
}

/** Pick a pod for each query that matched several, then show the panels. */
export function App({ kube, found, namespace, container, pod, onFs }: Props) {
  const [picked, setPicked] = useState<Target[]>(() => found.filter((f) => f.targets.length === 1).length === found.length ? found.map((f) => f.targets[0]!) : []);
  const next = found[picked.length];
  if (next) {
    if (next.targets.length === 1) {
      setPicked([...picked, next.targets[0]!]);
      return null;
    }
    return <Picker tool="file2pod" targets={next.targets} query={next.query} context={kube.context} onPick={(t) => setPicked([...picked, t])} />;
  }
  const pods = picked.map((t) => targetPlace(kube, t, pod, container));
  const places: [Place, Place] = pods.length === 1 ? [localPlace(), pods[0]!] : [pods[0]!, pods[1]!];
  return <Commander context={kube.context} places={places} choices={(fs, query) => choices(kube, fs, query, pod, namespace)} onFs={onFs} />;
}
