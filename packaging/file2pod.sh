#!/bin/sh
# Runs file2pod with the Node.js runtime shipped in the package, so no system Node.js is needed.
exec /usr/lib/file2pod/node /usr/lib/file2pod/file2pod.mjs "$@"
