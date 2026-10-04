# Logto for Railway. Built from the repo root (see .railway/railway.ts).
#
# Only here because Railway's config file cannot name an image or override
# its entrypoint; this is docker-compose.yml's `logto` service, pinned to
# the same version for the same reason.
FROM svhd/logto:1.43.0

# `--swe` is "skip when exists", so seeding is idempotent across restarts.
ENTRYPOINT ["sh", "-c", "npm run cli db seed -- --swe && npm start"]
