# PowerSync for Railway. Built from the repo root (see .railway/railway.ts).
#
# Railway cannot bind-mount a folder, so the config compose mounts at
# /config is copied in instead. docker/powersync stays the one copy of it.
FROM journeyapps/powersync-service:1.26.1

COPY docker/powersync/ /config/
ENV POWERSYNC_CONFIG_PATH=/config/service.yaml

# `unified` runs the replication worker and the sync API in one process.
CMD ["start", "-r", "unified"]
