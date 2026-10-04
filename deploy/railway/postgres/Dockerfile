# Postgres for Railway. Built from the repo root (see .railway/railway.ts).
#
# Railway's own Postgres template cannot run with `wal_level = logical` --
# the image rewrites `postgresql.auto.conf`, so `ALTER SYSTEM` reverts -- and
# PowerSync cannot replicate without it. So this is docker-compose.yml's
# `postgres` service baked into an image: same version, same flags, same
# init script.
FROM postgres:17-alpine

# Creates `logto`, `knorky` and `powersync` on the first boot of an empty
# volume, exactly as in compose.
COPY docker/postgres-init/ /docker-entrypoint-initdb.d/

# Railway mounts the volume at /var/lib/postgresql/data, and a fresh volume
# holds `lost+found`, which `initdb` refuses to initialise over. A
# subdirectory of the mount sidesteps that and still lives on the volume.
ENV PGDATA=/var/lib/postgresql/data/pgdata

CMD ["postgres", "-c", "wal_level=logical", "-c", "max_replication_slots=5", "-c", "max_wal_senders=5"]
