#!/bin/sh
# Creates the three databases the sync backend needs.
#
# Postgres only runs this when the data volume is empty, so it is a one-time
# bootstrap, not a migration. That is also why all three are created now even
# though accounts alone need only `logto`: adding one here later would skip
# every volume that already exists.
#
#   logto      Logto's own. It takes ownership of `public` and grants its role
#              full access to everything in it, so it cannot be shared.
#   knorky     The application tables. Replicated out to devices.
#   powersync  PowerSync's bucket storage. Its own, not shared with `knorky`.
set -eu

for db in logto knorky powersync; do
  echo "creating database $db"
  psql --username "$POSTGRES_USER" --dbname postgres <<-SQL
	SELECT 'CREATE DATABASE $db'
	 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$db')\gexec
SQL
done
