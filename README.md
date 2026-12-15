# file2pod

[![npm version](https://img.shields.io/npm/v/@soft2labs/file2pod)](https://www.npmjs.com/package/@soft2labs/file2pod)
[![CI](https://github.com/Soft2-Labs/file2pod/actions/workflows/ci.yml/badge.svg)](https://github.com/Soft2-Labs/file2pod/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-blue)](LICENSE)

**Copy files between your terminal and Kubernetes pods, or pod to pod, in two panels.** Your files on
one side, the pod's on the other, like Midnight Commander: browse both, then copy, move, rename,
delete, view or edit. Open another pod in a panel to copy straight from pod to pod. Containers without
a shell or tar (distroless, scratch) get a helper container that reaches their files.

![file2pod copying local files to a pod, then a folder from that pod to another](docs/file2pod-demo.gif)

file2pod is part of [k2ools](https://soft2.ai/k2ools), the Soft2Labs Kubernetes tools, with
[unklog](https://github.com/Soft2-Labs/unklog) and [kdiag](https://github.com/Soft2-Labs/kdiag).

```
 file2pod  ctx unklog-test   tab switch · space select · F5 copy · F9 open a pod · F1 help
╭─ local ~/demo ────────────────────────────╮╭─ pod file2pod-demo/shell · app /data ─────╮
│  Name                   Size     Modified ││  Name                   Size     Modified │
│ /..                       UP              ││ /..                       UP              │
│ /config                  DIR Dec 15 13:06 ││ /logs                    DIR Dec 15 13:05 │
│  dump.tar.gz            2.4M Dec 15 13:06 ││  hello.txt                 6 Dec 15 13:05 │
│  notes.md                 26 Dec 15 13:06 ││                                           │
│                                           ││                                           │
├───────────────────────────────────────────┤├───────────────────────────────────────────┤
│ 2 selected · 2.4M in files                ││                                           │
╰───────────────────────────────────────────╯╰───────────────────────────────────────────╯
╭────────────────────────────────────────────────────────────────────────────────────────╮
│ Copy 2 items                                                                           │
│ from local ~/demo                                                                      │
│ to   pod file2pod-demo/shell · app:/data                                               │
│ enter copy   esc cancel                                                                │
╰────────────────────────────────────────────────────────────────────────────────────────╯

1Help     3View     4Edit     5Copy     6Move     7Mkdir    8Delete   9Open     10Quit
```

## Install

With [Krew](https://krew.sigs.k8s.io):

```sh
kubectl krew index add soft2 https://github.com/Soft2-Labs/krew-index.git
kubectl krew install soft2/file2pod
kubectl file2pod <pod>
```

With npm (Node.js 22 or later):

```sh
npm install -g @soft2labs/file2pod
```

On Debian and Ubuntu:

```sh
sudo install -d /etc/apt/keyrings
curl -fsSL https://file2pod.soft2.ai/gpg.key | sudo gpg --dearmor -o /etc/apt/keyrings/file2pod.gpg
echo "deb [signed-by=/etc/apt/keyrings/file2pod.gpg] https://file2pod.soft2.ai/deb ./" | sudo tee /etc/apt/sources.list.d/file2pod.list
sudo apt update && sudo apt install file2pod
```

On Fedora, RHEL and openSUSE:

```sh
sudo curl -fsSLo /etc/yum.repos.d/file2pod.repo https://file2pod.soft2.ai/file2pod.repo
sudo dnf install file2pod
```

Or download a standalone executable for Linux, macOS or Windows from the
[latest release](https://github.com/Soft2-Labs/file2pod/releases/latest), unpack it and put `file2pod` on your `PATH`.

## Use

```sh
file2pod api                  # local files (left) and the pod whose name contains "api" (right)
file2pod -n prod deploy/web   # a pod of deployment web, in namespace prod
file2pod -c sidecar api       # the pod's sidecar container
file2pod api-0 api-1          # pod to pod: one pod on each side
```

`<query>` is part of a pod name, or `deploy/<name>` or `sts/<name>`. Without `-n` every namespace is
searched, and several matches open a picker. Without `-c`, file2pod shows the pod's default container
(the `kubectl.kubernetes.io/default-container` annotation), else its first. It uses your kubeconfig
like kubectl (`--context`, `--kubeconfig`, `$KUBECONFIG`).

F9 opens something else in the active panel: local files, another container of the same pod, or any
pod you search for, which is how you copy pod to pod after starting from your terminal.

### Keys

The function keys are Midnight Commander's; each also has a letter, for terminals that keep the
function keys for themselves.

| Key | |
| --- | --- |
| `tab` | the other panel |
| `↑` `↓` `pgup` `pgdn` `home` `end` | move |
| `enter` | open a directory; view a file |
| `backspace` | up a directory |
| `space`, `insert` | select or unselect, and move down; `*` inverts the selection, `esc` clears it |
| `F3`, `v` | view the file with `$PAGER` (`less`) |
| `F4`, `e` | edit the file with `$VISUAL` or `$EDITOR` (`vi`); a pod's file is saved back to the pod when you save it |
| `F5`, `c` | copy to the other panel's directory (asks first, and says what will be overwritten) |
| `F6`, `m` | move to the other panel's directory: a rename on the same side, otherwise a copy and a delete |
| `shift+F6`, `r` | rename |
| `F7`, `n` | make a directory |
| `F8`, `d`, `delete` | delete (asks first) |
| `F9`, `o` | open local files, another container of the pod, or another pod in this panel |
| `.` | show or hide hidden files |
| `ctrl+r` | reload both panels |
| `F10`, `q` | quit |

A copy shows its progress, size and speed in the status line; `esc` stops it (what was already written
stays).

## How files get in and out

Every copy is a tar stream from one side to the other, the way `kubectl cp` works: `tar` runs in the
container through `kubectl exec`-style connections, and file2pod packs or unpacks the local side
itself. Pod to pod, the stream goes through file2pod without touching your disk. Files written in a pod
belong to the container's user.

Containers without a shell, `tar` or `stat` (distroless, scratch and many slim images) can't do that.
For those, file2pod adds a **helper container**: an
[ephemeral container](https://kubernetes.io/docs/concepts/workloads/pods/ephemeral-containers/) from
its own small image, which shares the container's processes and reaches its files (volumes included)
through `/proc/1/root`. It runs as the container's user, so it may read and write what the container
may: the `runAsUser` of the container or the pod, or, when only the image sets the user, the one the
helper reads from the container's process (file2pod then starts a second helper as that user). When file2pod quits, the helper exits; Kubernetes keeps its entry in the pod
until the pod is replaced, as with `kubectl debug`. `--helper` uses it even for containers that have
tar and a shell.

In namespaces that enforce the *restricted* Pod Security Standard, file2pod retries the helper with
the settings that standard requires.

## The image

`ghcr.io/soft2-labs/file2pod:<version>`, built from [`image/`](image) for amd64 and arm64: BusyBox,
for `sh`, `tar`, `stat` and the other commands file2pod runs. file2pod uses the image of its own
version; pass `--image` to use a mirror in clusters that can't pull from ghcr.io.

## Permissions

| | RBAC in the namespace |
| --- | --- |
| containers with a shell and tar | `get` pods, `create` pods/exec |
| with the helper container | also `update` pods/ephemeralcontainers |

Listing pods across namespaces (for the search and the picker) is optional, as in kubectl.

## Try it

[`examples/pods.yaml`](examples/pods.yaml) creates pods with BusyBox, with GNU tar (Debian), with two
containers, and one with nothing but a binary, running as a non-root user, with a volume to write to:

```sh
kubectl apply -f examples/pods.yaml
file2pod -n file2pod-demo shell          # local ↔ pod
file2pod -n file2pod-demo shell gnu      # pod ↔ pod
file2pod -n file2pod-demo bare           # the helper container
```

## Development

```sh
npm install
npm test
npm run build && node dist/cli.js -n file2pod-demo shell
docker build -t file2pod:dev image && file2pod --image file2pod:dev …   # load file2pod:dev into your cluster first
```

file2pod shares its Kubernetes connection, pod lookup, picker and completion with unklog and kdiag
through [k2ools-commons](https://github.com/Soft2-Labs/k2ools-commons). Commit messages follow
[Conventional Commits](https://www.conventionalcommits.org); releases are made by release-please.

## License

Apache-2.0
