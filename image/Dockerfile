# The helper image file2pod adds to a pod as an ephemeral container when the container it copies to or
# from has no shell, tar or stat (distroless and scratch images):
#   ghcr.io/soft2-labs/file2pod:<file2pod version>
# Busybox has every command file2pod runs; file2pod-idle keeps the container alive while file2pod is
# connected. file2pod runs it as the user of the container it targets (runAsUser), so it may read and
# write the same files; nobody otherwise.
FROM busybox:1.37-musl

COPY --chmod=0755 file2pod-idle /usr/local/bin/

USER 65534:65534

HEALTHCHECK NONE
CMD ["file2pod-idle"]
